'use client';

import { useSyncExternalStore } from 'react';

import type { AskPlaceArgs, SafetyCheckArgs, ShowEmergencyArgs, ShowFollowupsArgs } from '@care-plan/ui-types';

import { AskPlaceCard } from '@/components/ask-place-card';
import { EmergencyBox, EmergencyCard } from '@/components/emergency-box';
import { QuestionCard } from '@/components/question-card';
import { useCarePlan } from '@/lib/care-plan-context';
import { cardsOf, lastUserIndex, latestCard, type DrawnCard } from '@/lib/story';
import { FollowUpResults } from '@/openui/followups';

/**
 * V2's emergency question, drawn the moment triage returns: ahead of everything else. A
 * tap is held while the agent works and sent when it is free. "Yes, I am in danger" keeps
 * the numbers on screen until V2's hotline card replaces them.
 */
function EmergencyQuestion({ question: asked, callId }: { question: Partial<SafetyCheckArgs>; callId: string }) {
  const { hold, plan } = useCarePlan();
  // V2's classifier is quick and can be noisy: its popup blocks the page only when the agent
  // agrees there is a risk now. Until then, or if it does not, it is a card that blocks
  // nothing, with the same hotlines.
  const agrees =
    Boolean(plan?.danger) ||
    (plan?.needs ?? []).some((n) => n.origin !== 'v2_inferred' && (n.code.startsWith('N-SAF') || n.urgency === 'U-0'));
  const question = asked.placement === 'popup' && !agrees ? { ...asked, placement: 'before_results' as const } : asked;
  useSyncExternalStore(hold.subscribe, hold.getVersion, hold.getVersion);
  if (!question.id || !question.stem) return null;
  hold.drawn(question.id, callId);
  const status = hold.status(callId);
  if (status === 'closed') return null;
  if (status !== 'open') {
    if (!hold.picked(callId).includes('U-0')) return null;
    return <EmergencyBox stem={question.stem} hotlines={question.hotlines} headingId={`held-${callId}`} />;
  }
  const id = question.id;
  return (
    <QuestionCard
      question={question as SafetyCheckArgs}
      onAnswer={(answer) =>
        hold.tap(callId, { kind: 'emergency', question_id: id, picked: answer.picked ?? [], skipped: Boolean(answer.skipped) })
      }
    />
  );
}

/** Safety first: V2's emergency question and hotlines, ahead of every other beat. */
export function EmergencySlot() {
  const { messages } = useCarePlan();
  const cards = cardsOf(messages);
  const ask = latestCard(cards, 'ask_emergency');
  const shown = latestCard(cards, 'show_emergency');
  if (!ask && !shown) return null;
  return (
    <div className="flex flex-col gap-3 pt-5">
      {/* V2's hotline card answers the question before it: the two are never both shown. */}
      {ask && !(shown && shown.index > ask.index) && (
        <EmergencyQuestion key={ask.id} callId={ask.id} question={ask.args as Partial<SafetyCheckArgs>} />
      )}
      {shown && <EmergencyCard key={shown.id} args={shown.args as Partial<ShowEmergencyArgs>} />}
    </div>
  );
}

/** Follow-ups the person chose to skip. */
const skipped = new Set<string>();
const skipListeners = new Set<() => void>();
const skip = (id: string) => {
  skipped.add(id);
  skipListeners.forEach((f) => f());
};
let skipVersion = 0;
const subscribeSkip = (f: () => void) => {
  const g = () => {
    skipVersion++;
    f();
  };
  skipListeners.add(g);
  return () => void skipListeners.delete(g);
};

/**
 * The agent's open questions. A clarifying follow-up shows above the place card: its answer
 * can change the need (and whether it needs a place), and the agent's message points at it.
 * Follow-ups stay until they are answered or skipped: saying more does not take them away.
 */
export function useQuestions() {
  const { messages, plan, hold } = useCarePlan();
  useSyncExternalStore(hold.subscribe, hold.getVersion, hold.getVersion);
  useSyncExternalStore(subscribeSkip, () => skipVersion, () => skipVersion);
  const cards = cardsOf(messages);
  const last = lastUserIndex(messages);
  const ask = latestCard(cards, 'ask_place');
  const place = ask && ask.args.need_code === plan?.focus && !plan?.place && !plan?.place_declined ? ask : undefined;
  // A question is waiting until it is tapped and sent, or answered in the person's words
  // (the agent reads those and lists them in the plan).
  const said = new Set(plan?.answered ?? []);
  const waiting = (id: string) => hold.status(id) !== 'sent' && !said.has(id);
  // Still open: not skipped, and not every question answered after newer words.
  const open = (card: DrawnCard | undefined) => {
    if (!card || skipped.has(card.id)) return undefined;
    const ids = ((card.args.questions as { id: string }[] | undefined) ?? []).map((q) => q.id);
    return card.index < last && !ids.some(waiting) ? undefined : card;
  };
  const followups = open(latestCard(cards, 'show_followups', (c) => (c.args.purpose ?? 'clarify') === 'clarify'));
  // A corner card's questions wait until each one is answered and sent (or the card is closed).
  const unanswered = (card: DrawnCard | undefined) =>
    ((card?.args.questions as { id: string }[] | undefined) ?? []).some((q) => waiting(q.id)) ? card : undefined;
  // Refining questions, for the need on screen; then, once the plan covers every need, what to
  // look at next.
  const refining = unanswered(open(latestCard(cards, 'show_followups', (c) => c.args.purpose === 'refine' && c.args.need_code === plan?.focus)));
  const explore = unanswered(open(latestCard(cards, 'show_followups', (c) => c.args.purpose === 'explore')));
  // Both can be open: a clarifying question (its answer can change the need) above the place.
  // One question at a time otherwise: while one waits under the need, the corner holds no
  // questions beside it. Seen live (2026-11-27): the inline question and "2 quick questions"
  // together left the person unsure which to answer first. The refining card comes after.
  // An answered question can stay on screen (with what was saved): only one still waiting counts.
  const inline = Boolean(place || unanswered(followups));
  const refine = inline ? undefined : refining;
  return { place, followups, refine, explore, inline, dismiss: skip };
}

export function Questions() {
  const { place, followups } = useQuestions();
  if (!place && !followups) return null;
  return (
    <div className="flex flex-col gap-3">
      {followups && (
        <FollowUpResults
          key={followups.id}
          callId={followups.id}
          args={followups.args as Partial<ShowFollowupsArgs>}
          onSkip={() => skip(followups.id)}
        />
      )}
      {place && <AskPlaceCard key={place.id} args={place.args as Partial<AskPlaceArgs>} />}
    </div>
  );
}
