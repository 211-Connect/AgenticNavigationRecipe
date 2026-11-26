import { describe, expect, it } from 'vitest';

import { Hold } from '@/lib/hold';

const followup = (question_id: string, ...picked: string[]) => ({ kind: 'followup' as const, question_id, picked });

describe('Hold', () => {
  it('sends a card action and an emergency answer at once', () => {
    const hold = new Hold();
    hold.act({ type: 'add', resource_id: 'r1' });
    hold.tap('call-1', { kind: 'emergency', question_id: 'emergency', picked: ['U-0'] });
    expect(hold.take()).toEqual({
      actions: [{ type: 'add', resource_id: 'r1' }],
      taps: [{ kind: 'emergency', question_id: 'emergency', picked: ['U-0'] }],
      message: null,
    });
    expect(hold.status('call-1')).toBe('sent');
    expect(hold.take()).toBeNull();
  });

  it('holds follow-up answers until every question in the group has one', () => {
    const hold = new Hold();
    hold.group('g', ['fq-1', 'fq-2'], false);
    hold.tap('fq-1', followup('fq-1', 'food'), 'g');
    expect(hold.take()).toBeNull();
    hold.tap('fq-1', followup('fq-1', 'housing'), 'g'); // changed before it went
    hold.tap('fq-2', followup('fq-2', 'today'), 'g');
    expect(hold.take()?.taps).toEqual([followup('fq-1', 'housing'), followup('fq-2', 'today')]);
    hold.tap('fq-1', followup('fq-1', 'food'), 'g'); // sent: no change
    expect(hold.picked('fq-1')).toEqual(['housing']);
  });

  it('sends a group with several picks only when Send is pressed', () => {
    const hold = new Hold();
    hold.group('g', ['fq-1'], true);
    hold.tap('fq-1', followup('fq-1', 'food', 'housing'), 'g');
    expect(hold.take()).toBeNull();
    hold.release('g');
    expect(hold.take()?.taps).toEqual([followup('fq-1', 'food', 'housing')]);
  });

  it('own words send everything held with them', () => {
    const hold = new Hold();
    hold.group('g', ['fq-1', 'fq-2'], false);
    hold.tap('fq-1', followup('fq-1', 'food'), 'g');
    hold.say('  my power is off  ');
    expect(hold.take()).toEqual({ actions: [], taps: [followup('fq-1', 'food')], message: 'my power is off' });
  });

  it('a hotline card that replaces the question closes it and drops a held tap', () => {
    const hold = new Hold();
    hold.tap('call-1', { kind: 'emergency', question_id: 'emergency', picked: ['U-1'] });
    hold.close('call-1');
    expect(hold.status('call-1')).toBe('closed');
    expect(hold.take()).toBeNull();
    hold.tap('call-1', { kind: 'emergency', question_id: 'emergency', picked: ['U-0'] });
    expect(hold.take()).toBeNull();
  });
});
