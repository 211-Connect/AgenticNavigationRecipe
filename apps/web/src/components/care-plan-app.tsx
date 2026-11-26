'use client';

import { CopilotChat, CopilotKitProvider, useAgent, useInterrupt, useRenderTool } from '@copilotkit/react-core/v2';
import { ClipboardList, SquarePen } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import type { QuestionAnswer, QuestionPayload, ShowEmergencyArgs, ShowResourcesArgs } from '@care-plan/ui-types';

import { CarePlanCard } from '@/components/care-plan-card';
import { EmergencyCard } from '@/components/emergency-box';
import { QuestionCard } from '@/components/question-card';
import { ResourceResults } from '@/components/resource-results';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { splitNeeds } from '@/lib/plan';
import { STARTERS } from '@/lib/starters';
import { EmergencyHoldProvider, useEmergencyHold } from '@/lib/emergency-hold';
import { AGENT_ID, CarePlanProvider, useCarePlan } from '@/lib/use-care-plan';
import { cn } from '@/lib/utils';

/**
 * V2's emergency question, drawn the moment triage returns: before the model has finished
 * reading, and before any card. A tap waits in the hold until the interrupt takes it.
 */
function EmergencyQuestion({ question, callId }: { question: Partial<QuestionPayload>; callId: string }) {
  const hold = useEmergencyHold();
  const id = question.id;
  useEffect(() => {
    if (id) hold.draw(id, callId);
  }, [hold, id, callId]);
  const status = useSyncExternalStore(hold.subscribe, () => hold.status(callId), () => 'open');
  if (!id || !question.stem || status !== 'open') return null;
  return <QuestionCard question={question as QuestionPayload} onAnswer={(answer) => hold.answer(callId, answer)} />;
}

/**
 * The interrupt that takes an answer. An emergency question already on screen draws
 * nothing new: the interrupt sends its held tap, or the next one.
 */
function InterruptQuestion({ question, resolve }: { question: QuestionPayload; resolve: (answer: QuestionAnswer) => void }) {
  const hold = useEmergencyHold();
  const drawn = question.kind === 'emergency' && hold.isDrawn(question.id);
  useEffect(() => {
    if (drawn) hold.claim(question.id, resolve);
  }, [drawn, hold, question.id, resolve]);
  if (drawn) return null;
  return <QuestionCard key={question.id} question={question} onAnswer={resolve} />;
}

/**
 * The page side of the AG-UI contract. Four registrations cover the whole of it:
 *
 *   TOOL_CALL_*  show_resources / show_emergency  ->  useRenderTool draws the card
 *                (show_resources carries an OpenUI Lang program: see openui/library.tsx)
 *   TOOL_CALL_*  ask_emergency                    ->  V2's emergency question, at once
 *   STATE_SNAPSHOT  the care plan and V2 URLs     ->  useAgent reads it (see useCarePlan)
 *   interrupt  a question V2 asked                ->  useInterrupt shows tap-to-answer options
 *
 * The argument types come from the agent's Pydantic models (@care-plan/ui-types).
 */
function AgentUi() {
  useRenderTool(
    {
      name: 'show_resources',
      parameters: z.custom<ShowResourcesArgs>(),
      render: ({ parameters }) => <ResourceResults args={parameters ?? {}} />,
    },
    [],
  );
  useRenderTool(
    {
      name: 'show_emergency',
      parameters: z.custom<ShowEmergencyArgs>(),
      render: ({ parameters, toolCallId }) => <EmergencyCard key={toolCallId} args={parameters ?? {}} />,
    },
    [],
  );
  useRenderTool(
    {
      name: 'ask_emergency',
      parameters: z.custom<QuestionPayload>(),
      render: ({ parameters, toolCallId }) => (
        <EmergencyQuestion key={toolCallId} callId={toolCallId} question={parameters ?? {}} />
      ),
    },
    [],
  );
  useInterrupt({
    agentId: AGENT_ID,
    render: ({ event, resolve }) => {
      const raw = event.value as QuestionPayload | string;
      const question: QuestionPayload = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return <InterruptQuestion key={question.id} question={question} resolve={(answer) => void resolve(answer)} />;
    },
  });
  return null;
}

function Starters() {
  const { send, ready, running, hasMessages } = useCarePlan();
  if (hasMessages) return null;
  return (
    <div className="border-b border-border px-4 py-2" data-testid="starters">
      <p className="mb-1.5 text-xs text-muted-foreground">Try one:</p>
      {/* Two columns on a phone, so each example is a full-size target; one row from md up. */}
      <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap">
        {STARTERS.map((starter) => (
          <Button
            key={starter.label}
            variant="outline"
            size="sm"
            disabled={running || !ready}
            title={starter.text}
            onClick={() => void send(starter.text)}
          >
            {starter.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** True from Tailwind's md breakpoint up. Starts false: the phone layout is the default. */
function useIsWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 48rem)');
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

/**
 * On a phone the chat has the whole screen, and the care plan is one tap away in a sheet
 * that rises from the bottom. The button keeps a running count, so adding a service shows
 * up without opening it.
 */
function PlanSheet() {
  const { plan } = useCarePlan();
  const [open, setOpen] = useState(false);
  const { own } = splitNeeds(plan);
  const added = own.reduce((count, need) => count + (need.resources ?? []).length, 0);
  const summary = `${own.length} ${own.length === 1 ? 'need' : 'needs'}, ${added} ${added === 1 ? 'service' : 'services'} added`;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        aria-label={`Care plan: ${summary}`}
        data-testid="open-care-plan"
        className="shrink-0"
      >
        <ClipboardList className="size-4" aria-hidden="true" />
        Plan
        <span
          aria-hidden="true"
          data-testid="plan-count"
          className={cn(
            'flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold',
            added > 0 ? 'bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground',
          )}
        >
          {added}
        </span>
      </Button>
      <span className="sr-only" role="status">
        {summary}
      </span>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent side="sheet" data-testid="care-plan-sheet" aria-describedby="plan-sheet-note">
          <DialogTitle className="sr-only">Care plan</DialogTitle>
          <DialogDescription id="plan-sheet-note" className="sr-only">
            The needs the agent heard and the services you added.
          </DialogDescription>
          <div aria-hidden="true" className="mx-auto h-1 w-10 shrink-0 rounded-full bg-border" />
          <CarePlanCard />
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Start over. One tap, no question asked: a new chat is cheap to get back to with the
 * example buttons, and a confirm step would slow down the case this is for. It does nothing
 * until there is a conversation to clear.
 */
function NewChatButton({ onNewChat }: { onNewChat: () => void }) {
  const { agent } = useAgent({ agentId: AGENT_ID });
  const { hasMessages } = useCarePlan();
  return (
    <Button
      variant="outline"
      disabled={!hasMessages}
      aria-label="New chat"
      title="Start a new chat. The care plan is cleared."
      data-testid="new-chat"
      className="shrink-0"
      onClick={() => {
        // Stop a reply that is still coming, so it cannot land in the new chat.
        if (agent.isRunning) agent.abortRun();
        onNewChat();
      }}
    >
      <SquarePen className="size-4 shrink-0" aria-hidden="true" />
      <span className="hidden md:inline">New chat</span>
    </Button>
  );
}

export function CarePlanApp() {
  const wide = useIsWide();
  // A new chat is a new conversation thread on the agent server too, not only an empty
  // screen: the old care plan must not come back. Giving the provider a new key drops the
  // agent with its thread, its messages and its shared state, and builds a fresh one.
  const [chat, setChat] = useState(0);
  return (
    <CopilotKitProvider
      key={chat}
      runtimeUrl="/api/copilotkit"
      agentId={AGENT_ID}
      showDevConsole={false}
      enableInspector={false}
    >
      <CarePlanProvider>
        <EmergencyHoldProvider>
        <AgentUi />
        <div className="mx-auto flex h-dvh max-w-7xl flex-col pt-[env(safe-area-inset-top)]">
          <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 md:py-3">
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold">V2 care plan demo</h1>
              <p className="hidden text-xs text-muted-foreground md:block">
                Describe a situation in plain words. The agent fills the needs, searches V2 and builds a care plan.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <NewChatButton onNewChat={() => setChat((n) => n + 1)} />
              {!wide && <PlanSheet />}
            </div>
          </header>
          <div className="flex min-h-0 flex-1">
            <main className="flex min-h-0 min-w-0 flex-1 flex-col pb-[env(safe-area-inset-bottom)]" aria-label="Chat">
              <Starters />
              <div className="min-h-0 flex-1">
                <CopilotChat agentId={AGENT_ID} className="h-full" />
              </div>
            </main>
            {wide && (
              <div className="w-96 shrink-0 overflow-y-auto border-l border-border p-4">
                <CarePlanCard />
              </div>
            )}
          </div>
        </div>
        </EmergencyHoldProvider>
      </CarePlanProvider>
    </CopilotKitProvider>
  );
}
