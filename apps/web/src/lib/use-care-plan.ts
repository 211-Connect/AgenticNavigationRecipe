'use client';

import { useAgent, useCopilotKit } from '@copilotkit/react-core/v2';
import { useCallback } from 'react';

import type { Action, CarePlan, SharedState } from '@care-plan/ui-types';

export const AGENT_ID = 'care_plan';

/**
 * The shared agent state, and the two ways the page changes it.
 *
 * `act` is a tap on a card: it writes the action into shared state and starts a run. The
 * agent's reducer node applies it with no model call and no V2 call. `send` is a message.
 */
export function useCarePlan() {
  // Until the runtime has answered, `agent` is a stand-in: a message sent to it is lost.
  const { agent, isReady } = useAgent({ agentId: AGENT_ID });
  const { copilotkit } = useCopilotKit();
  const state = (agent.state ?? {}) as SharedState;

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
    (mode: NonNullable<SharedState['mode']>) => {
      agent.setState({ ...(agent.state ?? {}), mode });
    },
    [agent],
  );

  return {
    plan: state.care_plan as CarePlan | undefined,
    calls: state.v2_calls ?? [],
    mode: state.mode ?? 'agent_led',
    ready: isReady,
    running: agent.isRunning,
    hasMessages: agent.messages.length > 0,
    act,
    send,
    setMode,
  };
}
