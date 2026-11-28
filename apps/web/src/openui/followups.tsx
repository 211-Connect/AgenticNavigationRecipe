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
import { ArrowUp, Check, X } from 'lucide-react';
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
const CallContext = createContext<{ callId: string; questions: FollowUpQuestion[]; onSkip?: () => void }>({ callId: '', questions: [] });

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

/**
 * "Other", in the row of answers: an empty box the person types their own answer into.
 * Enter answers the question; the answer then stays where the box was.
 */
function OtherAnswer({ id, stem, answer, disabled, onAnswer, only = false }: {
  id: string; stem: string; answer?: string; disabled?: boolean; onAnswer: (text: string) => void;
  /** The question has no choices: this box is the answer, not "Other". */
  only?: boolean;
}) {
  const [text, setText] = useState('');
  if (answer) {
    return (
      <span className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-brand bg-white px-3 py-2 text-sm ring-1 ring-brand" data-testid="followup-typed">
        <Check className="size-4 shrink-0" aria-hidden="true" />
        {answer}
      </span>
    );
  }
  return (
    <form
      className={cn('relative flex min-w-40 flex-1', !only && 'md:max-w-64')}
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) onAnswer(text.trim());
      }}
    >
      <label className="sr-only" htmlFor={id}>
        Your own answer to: {stem}
      </label>
      <input
        id={id}
        value={text}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        placeholder={only ? 'Type your answer…' : 'Other…'}
        enterKeyHint="send"
        data-testid="followup-other"
        className="min-h-11 w-full rounded-lg border border-dashed border-slate-900/15 bg-white/60 px-3 pr-10 text-base placeholder:text-muted-foreground focus-visible:border-solid focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:text-sm"
      />
      {text.trim() && (
        <button
          type="submit"
          aria-label="Send this answer"
          className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-brand hover:bg-brand/10 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
        >
          <ArrowUp className="size-4" aria-hidden="true" />
        </button>
      )}
    </form>
  );
}

function FollowUpsView({ questions }: { questions: QuestionData[] }) {
  const { callId, questions: drawn, onSkip } = useContext(CallContext);
  const { hold, running, plan } = useCarePlan();
  useSyncExternalStore(hold.subscribe, hold.getVersion, hold.getVersion);
  const keys = questions.map((_, i) => drawn[i]?.id ?? `${callId}-${i}`);
  // Answered in the chat box, not here: the agent read the answer and says so in the plan.
  const said = new Set(plan?.answered ?? []);
  hold.group(callId, keys, questions.some((q) => q.multi));
  const statuses = keys.map((key) => hold.status(key));
  // A question answered in the person's own words: what they typed, shown as its answer.
  const [typed, setTyped] = useState<Record<number, string>>({});
  // What was just answered, said for a moment where the question was.
  const [saved, setSaved] = useState<string[]>([]);
  const flash = (label: string) => {
    setSaved((s) => [...s, label]);
    setTimeout(() => setSaved((s) => s.filter((l) => l !== label)), 3000);
  };
  // One answer per question: a tap answers it. A question that takes several waits for Submit.
  const done = (i: number) => typed[i] != null || said.has(keys[i]) || statuses[i] === 'sent' || (!questions[i].multi && statuses[i] === 'held');

  // Several questions go together: an answer waits until every question has one, or until the
  // person presses Send. One question goes at once. Typed answers wait with the taps, then go as
  // the person's words.
  const several = questions.length > 1;
  const answered = (i: number, now = typed) => now[i] != null || hold.picked(keys[i]).length > 0;
  const finish = (now = typed) => {
    hold.release(callId);
    const words = questions.map((_, i) => now[i]).filter(Boolean);
    if (words.length) hold.say(words.join('. '));
  };
  const goesNow = (i: number, now = typed) => !several || questions.every((q, j) => j === i ? !q.multi : answered(j, now) && !questions[j].multi);

  const tap = (i: number, value: string) => {
    const key = keys[i];
    if (hold.status(key) === 'sent') return;
    const now = hold.picked(key);
    const picked = questions[i].multi
      ? now.includes(value) ? now.filter((v) => v !== value) : [...now, value]
      : [value];
    hold.tap(key, { kind: 'followup', question_id: key, picked }, callId);
    if (!questions[i].multi) {
      flash(questions[i].options.find((o) => o.value === value)?.label ?? value);
      // The last answer sends them all; until then, each waits.
      if (goesNow(i)) finish();
    }
  };

  const type = (i: number, text: string) => {
    const now = { ...typed, [i]: text };
    setTyped(now);
    flash(text);
    // A new message, read as the answer to the question: with the others, once they are in.
    if (goesNow(i, now)) finish(now);
  };

  if (questions.every((_, i) => done(i)) && saved.length === 0) return null;
  return (
    <section data-testid="followups" style={{ position: 'relative' }} className="glass flex flex-col gap-4 rounded-2xl p-3 pr-12 md:p-4 md:pr-12">
      {onSkip && (
        <button
          type="button"
          aria-label="Skip these questions"
          title="Skip"
          onClick={onSkip}
          className="absolute top-1.5 right-1.5 flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-white/70 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:size-8"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
      {questions.map((question, i) => {
        const picked = hold.picked(keys[i]);
        const sent = statuses[i] === 'sent';
        // An answered question leaves; one with no answer stays until it gets one.
        if (done(i)) return null;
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
              <OtherAnswer
                only={question.options.length === 0}
                id={`other-${keys[i]}`}
                stem={question.stem}
                answer={typed[i]}
                disabled={sent}
                onAnswer={(text) => type(i, text)}
              />
            </div>
          </div>
        );
      })}
      {saved.length > 0 && (
        <ul aria-live="polite" className="flex flex-col gap-1" data-testid="followups-saved">
          {saved.map((label) => (
            <li key={label} className="toast flex items-center gap-1.5 text-sm text-brand">
              <Check className="size-4 shrink-0" aria-hidden="true" />
              Saved: <span className="font-medium">{label}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2" aria-live="polite">
        {/* Send early: what there is goes now; a question left blank is fine. */}
        {(several || questions.some((q) => q.multi)) && questions.some((_, i) => answered(i) && statuses[i] !== 'sent') && (
          <Button data-testid="followups-send" onClick={() => finish()}>
            Send my answers
          </Button>
        )}
        <p className="text-sm text-muted-foreground" data-testid="followups-status">
          {questions.some((q, i) => q.multi && statuses[i] === 'held') && running ? 'I will look at your answers when I finish.' : ''}
        </p>
      </div>
    </section>
  );
}

/** The show_followups UI tool: its `ui` program, drawn with the follow-up library. */
export function FollowUpResults({ args, callId, onSkip }: { args: Partial<ShowFollowupsArgs>; callId: string; onSkip?: () => void }) {
  if (!args.ui) return null;
  return (
    <CallContext.Provider value={{ callId, questions: args.questions ?? [], onSkip }}>
      <Renderer response={args.ui} library={followUpLibrary} />
    </CallContext.Provider>
  );
}
