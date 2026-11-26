'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

import type { QuestionAnswer } from '@care-plan/ui-types';

/**
 * V2's emergency question reaches the page twice, and is answered once.
 *
 *   1. ask_emergency, a UI tool call drawn the moment triage returns, while the model is
 *      still reading. This is what the person sees.
 *   2. The interrupt, which AG-UI delivers only when the run stops. This is what takes the
 *      answer (its `resolve` resumes the run).
 *
 * A tap on (1) before (2) arrives is held here, and sent the moment the interrupt claims
 * it. A tap after is sent at once. When the interrupt arrives the page draws nothing new:
 * the question is already on screen. A show_emergency card that `replaces` the question
 * (the hotlines already answer it) closes it.
 *
 * Entries are keyed by tool call id, because V2 gives the emergency question the same id
 * on every message. The question id points to the latest draw.
 */
export type HoldStatus = 'open' | 'held' | 'sent' | 'closed';

type Resolve = (answer: QuestionAnswer) => void;
type Entry = { status: HoldStatus; held?: QuestionAnswer; resolve?: Resolve };

export class EmergencyHold {
  private latest = new Map<string, string>();
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private emit() {
    for (const listener of this.listeners) listener();
  }

  /** The question was drawn. A tool call drawn again (a re-render) is the same draw. */
  draw(questionId: string, callId: string) {
    if (this.entries.has(callId)) return;
    this.entries.set(callId, { status: 'open' });
    this.latest.set(questionId, callId);
    this.emit();
  }

  status(callId: string): HoldStatus {
    return this.entries.get(callId)?.status ?? 'open';
  }

  /** A tap on the drawn question. */
  answer(callId: string, answer: QuestionAnswer) {
    const entry = this.entries.get(callId);
    if (!entry || entry.status !== 'open') return;
    if (entry.resolve) {
      entry.status = 'sent';
      entry.resolve(answer);
    } else {
      entry.status = 'held';
      entry.held = answer;
    }
    this.emit();
  }

  /** True when the interrupt's question is already on screen, so it draws nothing. */
  isDrawn(questionId: string): boolean {
    const callId = this.latest.get(questionId);
    return Boolean(callId && this.entries.get(callId)?.status !== 'closed');
  }

  /** The interrupt arrived: send a held tap now, or take the next one. */
  claim(questionId: string, resolve: Resolve) {
    const callId = this.latest.get(questionId);
    const entry = callId ? this.entries.get(callId) : undefined;
    if (!entry) return;
    if (entry.status === 'held' && entry.held) {
      entry.status = 'sent';
      resolve(entry.held);
      entry.held = undefined;
      this.emit();
    } else if (entry.status === 'open') {
      entry.resolve = resolve;
    }
  }

  /** The hotlines already answer it: nobody has to. A held tap is dropped. */
  close(questionId: string) {
    const callId = this.latest.get(questionId);
    const entry = callId ? this.entries.get(callId) : undefined;
    if (!entry || entry.status === 'sent' || entry.status === 'closed') return;
    entry.status = 'closed';
    entry.held = undefined;
    this.emit();
  }
}

const HoldContext = createContext<EmergencyHold | null>(null);

/** Mount once per conversation: a new chat gets a new hold. */
export function EmergencyHoldProvider({ children }: { children: ReactNode }) {
  const [hold] = useState(() => new EmergencyHold());
  return <HoldContext.Provider value={hold}>{children}</HoldContext.Provider>;
}

export function useEmergencyHold(): EmergencyHold {
  const hold = useContext(HoldContext);
  if (!hold) throw new Error('useEmergencyHold must be used inside <EmergencyHoldProvider>');
  return hold;
}
