'use client';

import { Check } from 'lucide-react';
import { useState } from 'react';

import type { QuestionAnswer, QuestionPayload } from '@care-plan/ui-types';

import { EmergencyBox } from '@/components/emergency-box';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

type Props = {
  question: QuestionPayload;
  /** Resumes the interrupt. A tap is applied by the agent as it is, with no model call. */
  onAnswer: (answer: QuestionAnswer) => void;
};

/** Draw this many options first; "Show more" reveals the rest (as on Norse's v2 page). */
const OPTION_LIMIT = 4;

/**
 * A question V2 asked, relayed. The stem, the options and the hotlines are V2's own words.
 * The emergency question opens as a modal when its placement is `popup`.
 */
export function QuestionCard({ question, onAnswer }: Props) {
  const [busy, setBusy] = useState(false);
  const answer = (value: QuestionAnswer) => {
    if (busy) return;
    setBusy(true);
    onAnswer(value);
  };

  if (question.kind === 'emergency') {
    const box = (
      <EmergencyBox
        stem={question.stem}
        hotlines={question.hotlines}
        options={question.options}
        soft={question.placement !== 'popup'}
        busy={busy}
        headingId="emergency-question"
        onAnswer={(value) => answer({ picked: [value] })}
        onSkip={() => answer({ skipped: true })}
      />
    );
    if (question.placement !== 'popup') return box;
    return (
      <Dialog open>
        <DialogContent
          hideClose
          aria-describedby="emergency-note"
          data-testid="emergency-popup"
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogTitle className="sr-only">Emergency help</DialogTitle>
          {box}
          <DialogDescription id="emergency-note" className="text-sm text-muted-foreground">
            Your answer helps us show the right help first. You can skip this.
          </DialogDescription>
        </DialogContent>
      </Dialog>
    );
  }
  return <NeedQuestion question={question} busy={busy} answer={answer} />;
}

function NeedQuestion({
  question,
  busy,
  answer,
}: {
  question: QuestionPayload;
  busy: boolean;
  answer: (value: QuestionAnswer) => void;
}) {
  const options = question.options ?? [];
  // "Pick all that fit" over a single option reads wrong, so one option is a one-tap question.
  const multi = Boolean(question.multi_select) && options.length > 1;
  const [picked, setPicked] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [other, setOther] = useState('');
  const shown = showAll ? options : options.slice(0, OPTION_LIMIT);
  const subtle = question.placement === 'with_results';

  const tap = (value: string) => {
    if (!multi) return answer({ picked: [value] });
    setPicked((current) => (current.includes(value) ? current.filter((v) => v !== value) : [...current, value]));
  };

  return (
    <section
      aria-labelledby={`question-${question.id}`}
      data-testid="question"
      className={cn(
        'flex flex-col gap-3 rounded-lg border p-3 md:p-4',
        subtle ? 'border-border bg-muted' : 'border-orange-400 bg-orange-50',
      )}
    >
      <h2 id={`question-${question.id}`} className="text-base font-semibold">
        {question.stem}
      </h2>
      {multi && <p className="text-sm text-muted-foreground">Pick all that fit.</p>}
      <div role="group" aria-labelledby={`question-${question.id}`} className="flex flex-col gap-2">
        {shown.map((option) => {
          const on = picked.includes(option.value);
          return (
            <Button
              key={option.value}
              variant="outline"
              disabled={busy}
              aria-pressed={multi ? on : undefined}
              title={option.description ?? undefined}
              className={cn(
                'h-auto min-h-11 justify-between gap-3 px-3 py-2 text-left whitespace-normal',
                on && 'border-brand ring-1 ring-brand',
              )}
              onClick={() => tap(option.value)}
            >
              <span className="flex items-center gap-2">
                {multi && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded border border-border',
                      on && 'border-brand bg-brand text-brand-foreground',
                    )}
                  >
                    {on && <Check className="size-3" />}
                  </span>
                )}
                {option.label}
              </span>
              {typeof option.results_count === 'number' && (
                <span
                  className={cn(
                    'shrink-0 text-xs',
                    option.results_count === 0 ? 'text-red-700' : 'text-muted-foreground',
                  )}
                >
                  {option.results_count} {option.results_count === 1 ? 'service' : 'services'}
                </span>
              )}
            </Button>
          );
        })}
        {options.length > shown.length && (
          <Button variant="link" size="sm" className="self-start px-1" onClick={() => setShowAll(true)}>
            Show {options.length - shown.length} more
          </Button>
        )}
      </div>
      {question.allow_other && (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (other.trim()) answer({ other: other.trim() });
          }}
        >
          <label className="sr-only" htmlFor={`other-${question.id}`}>
            Something else
          </label>
          <input
            id={`other-${question.id}`}
            value={other}
            onChange={(event) => setOther(event.target.value)}
            placeholder="Something else? Say it in your own words"
            disabled={busy}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-white px-3 text-base focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-9 md:text-sm"
          />
          <Button type="submit" variant="outline" disabled={busy || !other.trim()}>
            Send
          </Button>
        </form>
      )}
      <div className="flex flex-wrap gap-2">
        {multi && (
          <Button disabled={busy || picked.length === 0} onClick={() => answer({ picked })}>
            Continue
          </Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={() => answer({ skipped: true })}>
          {question.none_of_these ? 'None of these' : 'Skip'}
        </Button>
      </div>
    </section>
  );
}
