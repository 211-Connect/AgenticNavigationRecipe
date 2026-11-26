'use client';

import { useState } from 'react';

import type { QuestionPayload } from '@care-plan/ui-types';

import { EmergencyBox } from '@/components/emergency-box';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

export type EmergencyAnswer = { picked?: string[]; skipped?: boolean };

type Props = {
  question: QuestionPayload;
  /** The tap. It is held while the agent works, then sent: code applies it, no model reads it. */
  onAnswer: (answer: EmergencyAnswer) => void;
};

/**
 * V2's emergency question, drawn the moment triage returns. The stem, the options and the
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
