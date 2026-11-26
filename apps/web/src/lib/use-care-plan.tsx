'use client';

import { useAgent, useCopilotKit } from '@copilotkit/react-core/v2';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { Action, SharedState } from '@care-plan/ui-types';

import { CarePlanContextObject as Context, type CarePlanContext, type Mode } from '@/lib/care-plan-context';

export { useCarePlan } from '@/lib/care-plan-context';

export const AGENT_ID = 'care_plan';

/**
 * The one place that listens to the agent. Mount it once, above the chat.
 *
 * Why one place: the agent tells a run's end only to the listeners that were there when
 * the run started. A card is drawn in the middle of a run, so a card that listened for
 * itself would never hear the run finish and would stay "busy" for good. This provider is
 * there before any run, and the cards read from it.
 */
export function CarePlanProvider({ children }: { children: ReactNode }) {
  const { agent, isReady } = useAgent({ agentId: AGENT_ID });
  const { copilotkit } = useCopilotKit();
  const state = (agent.state ?? {}) as SharedState;

  const [running, setRunning] = useState(agent.isRunning);
  useEffect(() => {
    setRunning(agent.isRunning);
    const { unsubscribe } = agent.subscribe({
      onRunInitialized: () => setRunning(true),
      onRunFinalized: () => setRunning(false),
      onRunFailed: () => setRunning(false),
    });
    return unsubscribe;
  }, [agent]);

  const act = useCallback(
    async (action: Action) => {
      if (agent.isRunning) return;
      agent.setState({ ...(agent.state ?? {}), actions: [action] });
      await copilotkit.runAgent({ agent });
    },
    [agent, copilotkit],
  );

  const send = useCallback(
    async (text: string) => {
      if (agent.isRunning) return;
      agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: text });
      await copilotkit.runAgent({ agent });
    },
    [agent, copilotkit],
  );

  const setMode = useCallback(
    (mode: Mode) => agent.setState({ ...(agent.state ?? {}), mode }),
    [agent],
  );

  const plan = state.care_plan;
  const calls = state.v2_calls;
  const mode = state.mode ?? 'agent_led';
  const hasMessages = agent.messages.length > 0;
  const value = useMemo<CarePlanContext>(
    () => ({ plan, calls: calls ?? [], mode, ready: isReady, running, hasMessages, act, send, setMode }),
    [plan, calls, mode, isReady, running, hasMessages, act, send, setMode],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
