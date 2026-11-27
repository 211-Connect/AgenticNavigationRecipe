'use client';

import { createContext, useContext } from 'react';

import type { Action, CarePlan, V2Call } from '@care-plan/ui-types';

import type { Hold } from '@/lib/hold';

/** A chat message as the agent keeps it (AG-UI). Tool calls are the cards the agent drew. */
export type ChatMessage = {
  id: string;
  role: string;
  content?: unknown;
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
};

/** What the agent is doing now, from its `agent_activity` events. Cleared when a run ends. */
export type Activity = {
  kind: 'thinking' | 'place' | 'searching' | 'widening' | 'found' | 'gap' | 'reassessed';
  text: string;
  need_code?: string | null;
  /** How far the search reaches: the person's area, about 10 miles around it, or anywhere. */
  scope?: 'place' | 'nearby' | 'anywhere';
  /** Which way a widened search went: `area` (same need, farther) or `need` (wider need, near). */
  branch?: 'area' | 'need';
  /** The broader need a widened search used. */
  broad?: string | null;
};

export type CarePlanContext = {
  /** This conversation's thread on the agent server, to hand it to a person at 211. */
  sessionId?: string;
  /** The step the agent is on, while a run goes. */
  activity: Activity | null;
  /** Every step of the last run, in order. */
  trail?: Activity[];
  /** The conversation, oldest first. */
  messages: ChatMessage[];
  plan: CarePlan | undefined;
  calls: V2Call[];
  /** False until the runtime has answered: before that the agent is a stand-in. */
  ready: boolean;
  running: boolean;
  hasMessages: boolean;
  /** Taps held while a run is going, sent as the next run's input. */
  hold: Hold;
  /** A tap on a card: held, then a state write and a run. No model call and no V2 call. */
  act: (action: Action) => void;
  send: (text: string) => Promise<void>;
};

/** Kept apart from the provider so cards and tests can read it without the chat kit. */
export const CarePlanContextObject = createContext<CarePlanContext | null>(null);

/** The shared care plan state and the ways the page changes it. */
export function useCarePlan(): CarePlanContext {
  const value = useContext(CarePlanContextObject);
  if (!value) throw new Error('useCarePlan must be used inside <CarePlanProvider>');
  return value;
}
