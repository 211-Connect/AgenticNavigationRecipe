// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CarePlanContextObject, type CarePlanContext } from '@/lib/care-plan-context';
import { Hold } from '@/lib/hold';

import { RefineCard } from './refine-card';
import { Questions, useQuestions } from './story';

afterEach(cleanup);

const kind = [
  'root = FollowUps([q1], w)',
  'q1 = Question("What kind of food help do you need?", [c1, c2], false)',
  'c1 = Choice("Groceries this week", "groceries")',
  'c2 = Choice("Food stamps", "snap")',
  'w = OwnWords()',
].join('\n');

function card(id: string, name: string, args: Record<string, unknown>) {
  return { id, name, args };
}

function page(cards: ReturnType<typeof card>[], view: () => ReactNode = () => <Questions />) {
  const messages = [
    { id: 'u1', role: 'user', content: 'food' },
    {
      id: 'a1',
      role: 'assistant',
      content: '',
      toolCalls: cards.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })),
    },
  ];
  const value = {
    activity: null, messages, plan: { needs: [{ code: 'N-FOD-01', label: 'Money for Food', needs_place: true }], focus: 'N-FOD-01' },
    calls: [], ready: true, running: false, hasMessages: true, hold: new Hold(), act: vi.fn(), send: vi.fn(async () => {}),
  } as unknown as CarePlanContext;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <CarePlanContextObject.Provider value={value}>{children}</CarePlanContextObject.Provider>
  );
  const View = view;
  return render(<View />, { wrapper });
}

describe('the open questions', () => {
  it('shows a clarifying question above the place card, never hidden behind it', () => {
    // Seen on the page (2026-11-27): "food" drew both, and only the place showed.
    page([
      card('c1', 'show_followups', {
        purpose: 'clarify', ui: kind,
        questions: [{ id: 'fq-1', stem: 'What kind of food help do you need?', multi: false, choices: [] }],
      }),
      card('c2', 'ask_place', { need_code: 'N-FOD-01', need_label: 'Money for Food', stem: 'Where should I look for money for food?', note: '' }),
    ]);
    const question = screen.getByText('What kind of food help do you need?');
    const place = screen.getByText('Where should I look for money for food?');
    expect(question.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('one question at a time', () => {
  const refine = card('r1', 'show_followups', {
    purpose: 'refine', need_code: 'N-FOD-01', ui: kind,
    questions: [{ id: 'fq-9', stem: 'Who is the food for?', multi: false, choices: [] }],
  });
  function Corner() {
    const { refine: shown, inline } = useQuestions();
    return <p data-testid="corner">{inline ? 'inline' : 'none'}:{shown ? 'refine' : 'none'}</p>;
  }

  it('holds the refining card while a question waits under the need', () => {
    // Seen live (2026-11-27): an open question under the need and "2 quick questions" in the
    // corner, and the person did not know which to answer first.
    const clarify = card('c1', 'show_followups', {
      purpose: 'clarify', ui: kind,
      questions: [{ id: 'fq-1', stem: 'What kind of food help do you need?', multi: false, choices: [] }],
    });
    page([clarify, refine], () => <Corner />);
    expect(screen.getByTestId('corner').textContent).toBe('inline:none');
  });

  it('offers the refining card once nothing waits under the need', () => {
    page([refine], () => <Corner />);
    expect(screen.getByTestId('corner').textContent).toBe('none:refine');
  });
});

describe('the refine card', () => {
  it('counts the questions still waiting, not every one it came with', () => {
    // Seen on the page (2026-11-27): it said "2 quick questions" and opened to one, because the
    // other was already answered.
    const hold = new Hold();
    const questions = [
      { id: 'fq-7', stem: 'Who is the food for?', multi: false, choices: [] },
      { id: 'fq-8', stem: 'Can you get to a pantry?', multi: false, choices: [] },
    ];
    hold.tap('fq-7', { kind: 'followup', question_id: 'fq-7', picked: ['me'] });
    hold.take(); // fq-7 sent
    const value = {
      activity: null, messages: [], plan: { needs: [] }, calls: [], ready: true, running: false, hasMessages: true,
      hold, act: vi.fn(), send: vi.fn(async () => {}),
    } as unknown as CarePlanContext;
    render(
      <CarePlanContextObject.Provider value={value}>
        <RefineCard card={{ id: 'r1', name: 'show_followups', index: 1, args: { purpose: 'refine', questions, ui: '' } }} onClose={() => {}} />
      </CarePlanContextObject.Provider>,
    );
    expect(screen.getByTestId('refine').textContent).toContain('One quick question');
  });
});
