'use client';

import { useAgent, useCopilotKit } from '@copilotkit/react-core/v2';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { Action, SharedState } from '@care-plan/ui-types';

import { CarePlanContextObject as Context, type Activity, type CarePlanContext, type ChatMessage } from '@/lib/care-plan-context';
import { Hold } from '@/lib/hold';

export { useCarePlan } from '@/lib/care-plan-context';

export const AGENT_ID = 'care_plan';

/**
 * The one place that listens to the agent. Mount it once, above the chat.
 *
 * Why one place: the agent tells a run's end only to the listeners that were there when
 * the run started. A card is drawn in the middle of a run, so a card that listened for
 * itself would never hear the run finish and would stay "busy" for good. This provider is
 * there before any run, and the cards read from it.
 *
 * It also owns the hold: taps made while a run is going wait here, and go as one input
 * (`actions`, `taps`, and own words as a message) the moment the run ends.
 */
export function CarePlanProvider({ children }: { children: ReactNode }) {
  const { agent, isReady } = useAgent({ agentId: AGENT_ID });
  const { copilotkit } = useCopilotKit();
  const state = (agent.state ?? {}) as SharedState;
  const [hold] = useState(() => new Hold());
  const flushing = useRef(false);

  const flush = useCallback(async () => {
    if (flushing.current || agent.isRunning) return;
    const batch = hold.take();
    if (!batch) return;
    flushing.current = true;
    try {
      agent.setState({ ...(agent.state ?? {}), actions: batch.actions, taps: batch.taps });
      if (batch.message) agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: batch.message });
      await copilotkit.runAgent({ agent });
    } finally {
      flushing.current = false;
      // Something may have been tapped while this run went.
      setTimeout(() => void flush(), 0);
    }
  }, [agent, copilotkit, hold]);

  const [running, setRunning] = useState(agent.isRunning);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [...(agent.messages as ChatMessage[])]);
  // What the agent did this run, step by step, as each started. Kept after the run, so the
  // page can say what was done; a new run starts a new trail.
  const [trail, setTrail] = useState<Activity[]>([]);
  useEffect(() => {
    setRunning(agent.isRunning);
    setMessages([...(agent.messages as ChatMessage[])]);
    const { unsubscribe } = agent.subscribe({
      onMessagesChanged: () => setMessages([...(agent.messages as ChatMessage[])]),
      // A card the agent draws mid-run shows at once, not when the run ends.
      onEvent: () => {
        queueMicrotask(() => setMessages([...(agent.messages as ChatMessage[])]));
      },
      onRunInitialized: () => {
        setRunning(true);
        setTrail([]);
      },
      onCustomEvent: ({ event }) => {
        if (event.name === 'agent_activity') setTrail((t) => [...t, event.value as Activity]);
      },
      onRunFinalized: () => {
        setRunning(false);
        setTimeout(() => void flush(), 0);
      },
      onRunFailed: () => setRunning(false),
    });
    return unsubscribe;
  }, [agent, flush]);

  // A tap while nothing runs goes at once.
  useEffect(() => hold.subscribe(() => setTimeout(() => void flush(), 0)), [hold, flush]);

  const act = useCallback((action: Action) => hold.act(action), [hold]);

  const send = useCallback(
    async (text: string) => {
      if (agent.isRunning) return hold.say(text);
      agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: text });
      await copilotkit.runAgent({ agent });
    },
    [agent, copilotkit, hold],
  );

  const plan = state.care_plan;
  const calls = state.v2_calls;
  const hasMessages = messages.length > 0;
  const value = useMemo<CarePlanContext>(
    () => ({ sessionId: agent.threadId, activity: running ? trail[trail.length - 1] ?? null : null, trail, messages, plan, calls: calls ?? [], ready: isReady, running, hasMessages, hold, act, send }),
    [agent.threadId, trail, messages, plan, calls, isReady, running, hasMessages, hold, act, send],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
