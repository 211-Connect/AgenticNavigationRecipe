// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { createParser } from '@openuidev/react-lang';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CarePlanContextObject, type CarePlanContext } from '@/lib/care-plan-context';
import { Hold } from '@/lib/hold';

import { FollowUpResults, followUpLibrary } from './followups';

afterEach(cleanup);

const program = readFileSync(path.resolve(__dirname, '../../../../fixtures/openui/followups.openui'), 'utf8');
const questions = [{
  id: 'fq-1', stem: 'What do you need help with most?', multi: false,
  choices: [{ label: 'Money for food', value: 'food' }],
}];

function withHold(running = false) {
  const hold = new Hold();
  const value: CarePlanContext = {
    activity: null, messages: [], plan: { needs: [] }, calls: [], ready: true, running, hasMessages: true, hold,
    act: vi.fn(), send: vi.fn(async () => {}),
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <CarePlanContextObject.Provider value={value}>{children}</CarePlanContextObject.Provider>
  );
  return { hold, wrapper };
}

describe('follow-up questions, as the agent rewrites them', () => {
  it('parses the golden program with the follow-up library', () => {
    const result = createParser(followUpLibrary.toJSONSchema()).parse(program);
    expect(result.meta.errors).toEqual([]);
    expect(result.meta.unresolved).toEqual([]);
    const root = result.root as unknown as { typeName: string; props: { questions: { props: { stem: string; options: unknown[] } }[] } };
    expect(root.typeName).toBe('FollowUps');
    expect(root.props.questions[0].props.stem).toBe('What do you need help with most?');
    expect(root.props.questions[0].props.options).toHaveLength(4);
  });

  it('holds a tap under the question id, and one question answered is ready to send', () => {
    const { hold, wrapper } = withHold(true);
    render(<FollowUpResults callId="call-1" args={{ ui: program, questions }} />, { wrapper });
    fireEvent.click(screen.getByRole('button', { name: 'Money for food' }));
    expect(hold.status('fq-1')).toBe('held');
    // A tap answers it: the question leaves, and says what was saved.
    expect(screen.queryByRole('button', { name: 'Money for food' })).toBeNull();
    expect(screen.getByTestId('followups-saved').textContent).toContain('Money for food');
    expect(hold.take()?.taps).toEqual([{ kind: 'followup', question_id: 'fq-1', picked: ['food'] }]);
  });

  it('a question with no choices is a box to type the answer in', () => {
    const { wrapper } = withHold();
    const typed = 'root = FollowUps([q1], w)\nq1 = Question("What worries you most about next month?", [], false)\nw = OwnWords()';
    render(
      <FollowUpResults callId="call-2" args={{ ui: typed, questions: [{ id: 'fq-2', stem: 'What worries you most about next month?', multi: false, choices: [] }] }} />,
      { wrapper },
    );
    expect(screen.getByText('What worries you most about next month?')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByTestId('followup-other').getAttribute('placeholder')).toBe('Type your answer…');
  });

  it('own words become a held message', () => {
    const { hold, wrapper } = withHold();
    render(<FollowUpResults callId="call-1" args={{ ui: program, questions }} />, { wrapper });
    fireEvent.change(screen.getByTestId('followup-other'), { target: { value: 'my heat is off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send this answer' }));
    expect(hold.take()?.message).toBe('my heat is off');
  });
});
