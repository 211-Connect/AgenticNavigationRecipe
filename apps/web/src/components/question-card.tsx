'use client';

import { useState } from 'react';

import type { SafetyCheckArgs } from '@care-plan/ui-types';

import { Phone, ShieldAlert, X } from 'lucide-react';

import { EmergencyBox } from '@/components/emergency-box';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { telHref } from '@/lib/details';

export type EmergencyAnswer = { picked?: string[]; skipped?: boolean };

type Props = {
  question: SafetyCheckArgs;
  /** The tap. It is held while the agent works, then sent: code applies it, no model reads it. */
  onAnswer: (answer: EmergencyAnswer) => void;
};

/**
 * V2's safety check (its emergency question), drawn the moment triage returns: a safety valve,
 * not how the agent asks (that is follow-ups). The stem, the options and the
 * hotlines are V2's own words. It opens as a modal when its placement is `popup`, and is a
 * card in the chat otherwise.
 */
export function QuestionCard({ question, onAnswer }: Props) {
  const [busy, setBusy] = useState(false);
  const answer = (value: EmergencyAnswer) => {
    if (busy) return;
    setBusy(true);
    onAnswer(value);
  };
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
  if (question.placement !== 'popup') {
    return <SoftEmergency question={question} busy={busy} onYes={(value) => answer({ picked: [value] })} onSkip={() => answer({ skipped: true })} />;
  }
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

/**
 * The question when nothing says the person is in danger now: one quiet line, with the
 * numbers and the one answer that matters. Closing it skips the question.
 */
function SoftEmergency({ question, busy, onYes, onSkip }: {
  question: SafetyCheckArgs; busy: boolean; onYes: (value: string) => void; onSkip: () => void;
}) {
  const yes = (question.options ?? []).find((o) => o.value === 'U-0');
  return (
    <section
      aria-label="Emergency help"
      role="status"
      data-testid="emergency"
      data-soft="true"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-orange-300/70 bg-orange-50/80 py-2 pr-1 pl-3 text-sm text-orange-950 backdrop-blur"
    >
      <ShieldAlert className="size-4 shrink-0 text-orange-700" aria-hidden="true" />
      <span className="min-w-0 flex-1 font-medium">{question.stem}</span>
      <span className="flex flex-wrap items-center gap-1.5">
        {(question.hotlines ?? []).map((line) => (
          <a
            key={line.number}
            href={telHref(line.number)}
            aria-label={`Call ${line.number}, ${line.label}`}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2.5 font-semibold text-orange-800 hover:bg-orange-100 md:min-h-8"
          >
            <Phone className="size-3.5" aria-hidden="true" />
            Call {line.number}
          </a>
        ))}
        {yes && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onYes(yes.value)}
            className="min-h-11 rounded-lg border border-orange-300 bg-white/80 px-2.5 font-medium text-orange-900 hover:bg-white disabled:opacity-50 md:min-h-8"
          >
            {yes.label}
          </button>
        )}
        <button
          type="button"
          aria-label="Dismiss"
          data-testid="emergency-skip"
          disabled={busy}
          onClick={onSkip}
          className="flex size-11 items-center justify-center rounded-lg text-orange-800 hover:bg-orange-100 disabled:opacity-50 md:size-8"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </span>
    </section>
  );
}
