'use client';

import { CopilotChat, CopilotKitProvider, useAgent, useRenderTool } from '@copilotkit/react-core/v2';
import { ClipboardList, ListOrdered, MessageSquare, SquarePen } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import type { AskPlaceArgs, QuestionPayload, ShowEmergencyArgs, ShowFollowupsArgs, ShowResourcesArgs } from '@care-plan/ui-types';

import { AskPlaceCard } from '@/components/ask-place-card';
import { CarePlanCard } from '@/components/care-plan-card';
import { EmergencyBox, EmergencyCard } from '@/components/emergency-box';
import { NeedSteps } from '@/components/need-steps';
import { QuestionCard } from '@/components/question-card';
import { ResultsList } from '@/components/results-list';
import { ResultsUpdate, ShowResultsContext } from '@/components/results-update';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { HighlightProvider } from '@/lib/highlight';
import { listOf, splitNeeds } from '@/lib/plan';
import { STARTERS } from '@/lib/starters';
import { AGENT_ID, CarePlanProvider, useCarePlan } from '@/lib/use-care-plan';
import { cn } from '@/lib/utils';
import { FollowUpResults } from '@/openui/followups';

/** MapLibre needs a browser: the map loads on the page only. */
const CarePlanMap = dynamic(() => import('@/components/map/care-plan-map').then((m) => m.CarePlanMap), {
  ssr: false,
  loading: () => <div className="size-full bg-[#eef0f2]" aria-hidden="true" />,
});

/**
 * V2's emergency question, drawn the moment triage returns: ahead of the model and every
 * card. A tap is held while the agent works and sent when it is free. "Yes, I am in danger"
 * keeps the numbers on screen until V2's hotline card replaces them.
 */
function EmergencyQuestion({ question, callId }: { question: Partial<QuestionPayload>; callId: string }) {
  const { hold } = useCarePlan();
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
      question={question as QuestionPayload}
      onAnswer={(answer) =>
        hold.tap(callId, { kind: 'emergency', question_id: id, picked: answer.picked ?? [], skipped: Boolean(answer.skipped) })
      }
    />
  );
}

/**
 * The page side of the AG-UI contract. Tool calls and shared state cover the whole of it:
 *
 *   TOOL_CALL_*  show_resources / show_emergency  ->  useRenderTool draws the card
 *                (show_resources carries an OpenUI Lang program: see openui/library.tsx)
 *   TOOL_CALL_*  ask_emergency                    ->  V2's emergency question, at once
 *   TOOL_CALL_*  show_followups                   ->  the model's questions (openui/followups.tsx)
 *   STATE_SNAPSHOT  the care plan and V2 URLs     ->  useAgent reads it (see useCarePlan)
 *   taps and card actions                         ->  held, then written to state with a run
 *
 * The argument types come from the agent's Pydantic models (@care-plan/ui-types).
 */
function AgentUi() {
  useRenderTool(
    {
      name: 'show_resources',
      parameters: z.custom<ShowResourcesArgs>(),
      // The cards are in the results list; the chat keeps one line saying it changed.
      render: ({ parameters }) => <ResultsUpdate args={parameters ?? {}} />,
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
  useRenderTool(
    {
      name: 'ask_place',
      parameters: z.custom<AskPlaceArgs>(),
      render: ({ parameters, toolCallId }) => <AskPlaceCard key={toolCallId} args={parameters ?? {}} />,
    },
    [],
  );
  useRenderTool(
    {
      name: 'show_followups',
      parameters: z.custom<ShowFollowupsArgs>(),
      render: ({ parameters, toolCallId }) => (
        <FollowUpResults key={toolCallId} callId={toolCallId} args={parameters ?? {}} />
      ),
    },
    [],
  );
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

/** True from a breakpoint up (md: 48rem, xl: 80rem). Starts false: the phone layout is the default. */
function useMinWidth(rem: number) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(`(min-width: ${rem}rem)`);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [rem]);
  return wide;
}

/**
 * The care plan, folded away: a sheet that rises from the bottom on a phone and slides in
 * from the right on a wider screen, where the map has the side of the page. The button
 * keeps a running count, so adding a service shows up without opening it.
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
        <span className="hidden sm:inline">Plan</span>
        <span className="hidden lg:inline">and notes</span>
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
            The needs the agent heard, the services you added, and the case notes.
          </DialogDescription>
          <div aria-hidden="true" className="mx-auto h-1 w-10 shrink-0 rounded-full bg-border" />
          <CarePlanCard />
        </DialogContent>
      </Dialog>
    </>
  );
}

type View = 'chat' | 'results';

/**
 * On a phone the chat and the results (the map above the list) take turns with the whole
 * screen. The results button counts the active need's list, so a change shows from the chat.
 */
function ViewToggle({ view, onView }: { view: View; onView: (view: View) => void }) {
  const { plan } = useCarePlan();
  const options = useMemo(() => {
    const active = plan?.needs?.find((n) => n.code === plan.focus) ?? plan?.needs?.find((n) => n.code === 'N-X');
    return listOf(active, plan?.dismissed ?? []).length;
  }, [plan]);
  const item = (value: View, label: string, icon: React.ReactNode, badge?: number) => (
    <button
      type="button"
      aria-label={badge ? `${label}, ${badge} on the list` : label}
      aria-pressed={view === value}
      data-testid={`view-${value}`}
      onClick={() => onView(value)}
      className={cn(
        'flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md px-2.5 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none',
        view === value ? 'bg-white shadow-sm' : 'text-muted-foreground',
      )}
    >
      {icon}
      <span className="hidden min-[360px]:inline">{label}</span>
      {badge ? (
        <span aria-hidden="true" className="flex min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[11px] font-semibold text-brand-foreground">
          {badge}
        </span>
      ) : null}
    </button>
  );
  return (
    <div role="group" aria-label="Show" className="flex shrink-0 rounded-lg bg-muted p-0.5" data-testid="view-toggle">
      {item('chat', 'Chat', <MessageSquare className="size-4" aria-hidden="true" />)}
      {item('results', 'Results', <ListOrdered className="size-4" aria-hidden="true" />, view === 'chat' ? options : 0)}
    </div>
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
  const wide = useMinWidth(48);
  const xl = useMinWidth(80);
  const [view, setView] = useState<View>('chat');
  const showResults = useCallback(() => {
    if (!wide) setView('results');
    document.getElementById('results-pane')?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [wide]);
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
        <ShowResultsContext.Provider value={showResults}>
        <HighlightProvider>
        <AgentUi />
        <div className="mx-auto flex h-dvh max-w-[96rem] flex-col pt-[env(safe-area-inset-top)]">
          <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 md:py-3">
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold">V2 care plan demo</h1>
              <p className="hidden text-xs text-muted-foreground md:block">
                Describe a situation in plain words. The agent fills the needs, searches V2 and builds a care plan.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <NewChatButton
                onNewChat={() => {
                  setChat((n) => n + 1);
                  setView('chat'); // a new conversation starts in the chat
                }}
              />
              {!wide && <ViewToggle view={view} onView={setView} />}
              <PlanSheet />
            </div>
          </header>
          <NeedSteps />
          {/*
            Phone: chat or results (the map above the list), one at a time, both mounted.
            md: chat | map above the list.  xl: chat | list | map, as Norse lays out search.
          */}
          <div className="flex min-h-0 flex-1">
            <main
              className={cn(
                'min-h-0 min-w-0 flex-1 flex-col pb-[env(safe-area-inset-bottom)]',
                !wide && view === 'results' ? 'hidden' : 'flex',
              )}
              aria-label="Chat"
            >
              <Starters />
              <div className="min-h-0 flex-1">
                <CopilotChat agentId={AGENT_ID} className="h-full" />
              </div>
            </main>
            <div
              data-testid="results-pane-wrap"
              className={cn(
                'min-h-0 flex-col border-border',
                !wide ? (view === 'results' ? 'flex flex-1' : 'hidden') : xl ? 'flex w-[62%] flex-row border-l' : 'flex w-[50%] border-l',
              )}
            >
              <section
                aria-label="Map"
                data-testid="map-pane"
                className={cn('min-h-0 shrink-0', xl ? 'order-2 h-full flex-1 border-l border-border' : 'h-[38%] border-b border-border')}
              >
                <CarePlanMap />
              </section>
              <section
                id="results-pane"
                aria-label="Results"
                data-testid="results-pane"
                className={cn('min-h-0 overflow-y-auto pb-[env(safe-area-inset-bottom)]', xl ? 'order-1 w-[26rem] shrink-0' : 'flex-1')}
              >
                <ResultsList />
              </section>
            </div>
          </div>
        </div>
        </HighlightProvider>
        </ShowResultsContext.Provider>
      </CarePlanProvider>
    </CopilotKitProvider>
  );
}
