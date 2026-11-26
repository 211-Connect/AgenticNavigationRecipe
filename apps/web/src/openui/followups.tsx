'use client';

/**
 * The follow-up question library: the one piece of OpenUI the model writes.
 *
 *   root = FollowUps([q1], w)
 *   q1 = Question("What do you need help with most?", [c1_1, c1_2], false)
 *   c1_1 = Choice("Money for food", "food")
 *   w = OwnWords()
 *
 * The agent checks the model's program against the same library and writes it again from
 * what it parsed (apps/api/src/care_plan_api/followups.py), so argument order is the
 * contract here too; fixtures/openui/followups.openui is the golden file.
 *
 * A tap is held (lib/hold.ts) and sent when the agent is free, as one input.
 */
import './no-devtools';

import { createLibrary, defineComponent, Renderer } from '@openuidev/react-lang';
import { Check } from 'lucide-react';
import { createContext, useContext, useState, useSyncExternalStore } from 'react';
import { z } from 'zod/v4';

import type { FollowUpQuestion, ShowFollowupsArgs } from '@care-plan/ui-types';

import { Button } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import { cn } from '@/lib/utils';

export const Choice = defineComponent({
  name: 'Choice',
  description: 'One answer to tap. Use it only inside a Question.',
  props: z.object({ label: z.string(), value: z.string() }),
  component: () => null,
});

export const Question = defineComponent({
  name: 'Question',
  description: 'One short question with 2 to 5 choices. Use it only inside FollowUps.',
  props: z.object({
    stem: z.string(),
    options: z.array(Choice.ref),
    multi: z.boolean().optional().describe('True when several choices can fit'),
  }),
  component: () => null,
});

export const OwnWords = defineComponent({
  name: 'OwnWords',
  description: 'A box for the person to answer in their own words.',
  props: z.object({}),
  component: () => null,
});

/** The tool call this program came from, and the question ids the agent gave it. */
const CallContext = createContext<{ callId: string; questions: FollowUpQuestion[] }>({ callId: '', questions: [] });

type QuestionData = { stem: string; multi?: boolean; options: { label: string; value: string }[] };

export const FollowUps = defineComponent({
  name: 'FollowUps',
  description: '1 to 3 follow-up questions, as buttons to tap, and a box for own words.',
  props: z.object({
    questions: z.array(Question.ref),
    ownWords: z.optional(OwnWords.ref),
  }),
  component: ({ props }) => {
    const questions = (props.questions ?? []).map((node) => {
      const data = (node as unknown as { props: { stem: string; multi?: boolean; options?: unknown[] } }).props;
      return {
        stem: data?.stem ?? '',
        multi: Boolean(data?.multi),
        options: (data?.options ?? []).map((c) => (c as { props: { label: string; value: string } }).props),
      } satisfies QuestionData;
    });
    return <FollowUpsView questions={questions} />;
  },
});

export const followUpLibrary = createLibrary({
  root: 'FollowUps',
  components: [FollowUps, Question, Choice, OwnWords],
});

function FollowUpsView({ questions }: { questions: QuestionData[] }) {
  const { callId, questions: drawn } = useContext(CallContext);
  const { hold, running } = useCarePlan();
  useSyncExternalStore(hold.subscribe, hold.getVersion, hold.getVersion);
  const keys = questions.map((_, i) => drawn[i]?.id ?? `${callId}-${i}`);
  hold.group(callId, keys, questions.some((q) => q.multi));
  const statuses = keys.map((key) => hold.status(key));
  const anyHeld = statuses.includes('held');
  const allSent = statuses.every((s) => s === 'sent');
  const [words, setWords] = useState('');

  const tap = (i: number, value: string) => {
    const key = keys[i];
    if (hold.status(key) === 'sent') return;
    const now = hold.picked(key);
    const picked = questions[i].multi
      ? now.includes(value) ? now.filter((v) => v !== value) : [...now, value]
      : [value];
    hold.tap(key, { kind: 'followup', question_id: key, picked }, callId);
  };

  return (
    <section data-testid="followups" className="flex flex-col gap-4 rounded-lg border border-border bg-muted p-3 md:p-4">
      {questions.map((question, i) => {
        const picked = hold.picked(keys[i]);
        const sent = statuses[i] === 'sent';
        const headingId = `followup-${keys[i]}`;
        return (
          <div key={keys[i]} data-testid="followup-question" className="flex flex-col gap-2">
            <h2 id={headingId} className="text-base font-semibold">
              {question.stem}
            </h2>
            {question.multi && <p className="text-sm text-muted-foreground">Pick all that fit.</p>}
            <div role="group" aria-labelledby={headingId} className="flex flex-col gap-2 md:flex-row md:flex-wrap">
              {question.options.map((option) => {
                const on = picked.includes(option.value);
                return (
                  <Button
                    key={option.value}
                    variant="outline"
                    aria-pressed={on}
                    disabled={sent && !on}
                    className={cn(
                      'h-auto min-h-11 justify-start gap-2 bg-white px-3 py-2 text-left whitespace-normal',
                      on && 'border-brand ring-1 ring-brand',
                    )}
                    onClick={() => tap(i, option.value)}
                  >
                    {on && <Check className="size-4 shrink-0" aria-hidden="true" />}
                    {option.label}
                  </Button>
                );
              })}
            </div>
          </div>
        );
      })}
      <form
        className="flex gap-2"
        data-testid="own-words"
        onSubmit={(event) => {
          event.preventDefault();
          if (!words.trim()) return;
          hold.say(words);
          setWords('');
        }}
      >
        <label className="sr-only" htmlFor={`own-${callId}`}>
          In your own words
        </label>
        <input
          id={`own-${callId}`}
          value={words}
          onChange={(event) => setWords(event.target.value)}
          placeholder="Or say it in your own words"
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-white px-3 text-base focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-9 md:text-sm"
        />
        <Button type="submit" variant="outline" disabled={!words.trim()}>
          Send
        </Button>
      </form>
      <div className="flex flex-wrap items-center gap-2" aria-live="polite">
        {anyHeld && (
          <Button data-testid="followups-send" onClick={() => hold.release(callId)}>
            Send my answers
          </Button>
        )}
        <p className="text-sm text-muted-foreground" data-testid="followups-status">
          {allSent ? 'Thank you. Your answers were sent.' : anyHeld && running ? 'I will look at your answers when I finish.' : ''}
        </p>
      </div>
    </section>
  );
}

/** The show_followups UI tool: its `ui` program, drawn with the follow-up library. */
export function FollowUpResults({ args, callId }: { args: Partial<ShowFollowupsArgs>; callId: string }) {
  if (!args.ui) return null;
  return (
    <CallContext.Provider value={{ callId, questions: args.questions ?? [] }}>
      <Renderer response={args.ui} library={followUpLibrary} />
    </CallContext.Provider>
  );
}
