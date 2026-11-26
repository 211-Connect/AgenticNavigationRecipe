import { describe, expect, it } from 'vitest';

import { cardsOf, lastUserIndex, latestCard, linesOf } from './story';

const messages = [
  { id: 'u1', role: 'user', content: 'I need food' },
  { id: 'a1', role: 'assistant', content: 'Looking now.' },
  { id: 'c1', role: 'assistant', content: '', toolCalls: [{ id: 't1', function: { name: 'ask_place', arguments: '{"need_code":"N-FOD-01"}' } }] },
  { id: 'r1', role: 'tool', content: 'shown' },
  { id: 'c2', role: 'assistant', content: '', toolCalls: [{ id: 't2', function: { name: 'ask_place', arguments: '{"need_co' } }] },
  { id: 'u2', role: 'user', content: '98101' },
];

describe('story', () => {
  it('reads the cards the agent drew, and leaves out one still streaming its arguments', () => {
    const cards = cardsOf(messages);
    expect(cards.map((c) => [c.id, c.args.need_code])).toEqual([['t1', 'N-FOD-01']]);
    expect(latestCard(cards, 'ask_place')?.id).toBe('t1');
  });

  it('keeps only the words, and finds the last thing the person said', () => {
    expect(linesOf(messages).map((l) => l.text)).toEqual(['I need food', 'Looking now.', '98101']);
    expect(lastUserIndex(messages)).toBe(5);
  });
});
