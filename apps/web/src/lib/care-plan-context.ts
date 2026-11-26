'use client';

import { createContext, useContext } from 'react';

import type { Action, CarePlan, SharedState, V2Call } from '@care-plan/ui-types';

export type Mode = NonNullable<SharedState['mode']>;

export type CarePlanContext = {
  plan: CarePlan | undefined;
  calls: V2Call[];
  mode: Mode;
  /** False until the runtime has answered: before that the agent is a stand-in. */
  ready: boolean;
  running: boolean;
  hasMessages: boolean;
  /** A tap on a card: a state write, then a run. No model call and no V2 call. */
  act: (action: Action) => Promise<void>;
  send: (text: string) => Promise<void>;
  setMode: (mode: Mode) => void;
};

/** Kept apart from the provider so cards and tests can read it without the chat kit. */
export const CarePlanContextObject = createContext<CarePlanContext | null>(null);

/** The shared care plan state and the ways the page changes it. */
export function useCarePlan(): CarePlanContext {
  const value = useContext(CarePlanContextObject);
  if (!value) throw new Error('useCarePlan must be used inside <CarePlanProvider>');
  return value;
}
