import { describe, expect, it, vi } from 'vitest';

import { EmergencyHold } from '@/lib/emergency-hold';

describe('EmergencyHold', () => {
  it('holds a tap made before the interrupt, and sends it when the interrupt claims it', () => {
    const hold = new EmergencyHold();
    hold.draw('emergency', 'call-1');
    hold.answer('call-1', { picked: ['U-0'] });
    expect(hold.status('call-1')).toBe('held');
    const resolve = vi.fn();
    expect(hold.isDrawn('emergency')).toBe(true);
    hold.claim('emergency', resolve);
    expect(resolve).toHaveBeenCalledWith({ picked: ['U-0'] });
    expect(hold.status('call-1')).toBe('sent');
    hold.claim('emergency', resolve); // a re-render claims again: nothing is sent twice
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('sends a tap made after the interrupt at once', () => {
    const hold = new EmergencyHold();
    hold.draw('emergency', 'call-1');
    const resolve = vi.fn();
    hold.claim('emergency', resolve);
    expect(resolve).not.toHaveBeenCalled();
    hold.answer('call-1', { skipped: true });
    expect(resolve).toHaveBeenCalledWith({ skipped: true });
  });

  it('a hotline card that replaces the question closes it and drops a held tap', () => {
    const hold = new EmergencyHold();
    hold.draw('emergency', 'call-1');
    hold.answer('call-1', { picked: ['U-0'] });
    hold.close('emergency');
    expect(hold.status('call-1')).toBe('closed');
    expect(hold.isDrawn('emergency')).toBe(false);
  });

  it('a new message draws a new question under the same V2 id', () => {
    const hold = new EmergencyHold();
    hold.draw('emergency', 'call-1');
    hold.answer('call-1', { picked: ['U-1'] });
    hold.claim('emergency', vi.fn());
    hold.draw('emergency', 'call-2');
    expect(hold.status('call-2')).toBe('open');
    hold.draw('emergency', 'call-1'); // the old card drawn again is not a new draw
    const resolve = vi.fn();
    hold.claim('emergency', resolve);
    hold.answer('call-2', { picked: ['U-0'] });
    expect(resolve).toHaveBeenCalledWith({ picked: ['U-0'] });
  });
});
