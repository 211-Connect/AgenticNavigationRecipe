'use client';

import { CopilotKitProvider, useAgent } from '@copilotkit/react-core/v2';
import { ArrowUp, Check, ClipboardList, Loader2, SquarePen } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { CarePlanCard } from '@/components/care-plan-card';
import { Situation } from '@/components/situation';
import { Stage } from '@/components/stage';
import { EmergencySlot } from '@/components/story';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { HighlightProvider } from '@/lib/highlight';
import { splitNeeds } from '@/lib/plan';
import { STARTERS } from '@/lib/starters';
import { cn } from '@/lib/utils';
import { AGENT_ID, CarePlanProvider, useCarePlan } from '@/lib/use-care-plan';
import { ViewProvider } from '@/lib/view';

/**
 * The page is one story, read top to bottom:
 *
 *   Situation  the person's words, and the needs SUNE heard in them, as steps
 *   (safety)   V2's emergency question and hotlines, ahead of the rest
 *   Stage      the need being worked: the agent's question, then the map and the list
 *
 * The plan is a sheet the flow bar opens. Everything is drawn from the shared state and
 * the agent's messages (the cards it drew are its tool calls), so the page shows where
 * things stand, in place, instead of a growing log.
 */

function Intro() {
  const { send, ready, running } = useCarePlan();
  return (
    <section aria-labelledby="intro-title" className="flex flex-col gap-4 pt-[12vh]" data-testid="starters">
      <h2 id="intro-title" className="text-2xl font-semibold text-balance">What is going on?</h2>
      <p className="text-muted-foreground">Say it in plain words, or start from one of these.</p>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {STARTERS.map((starter) => (
          <Button
            key={starter.label}
            variant="outline"
            disabled={running || !ready}
            title={starter.text}
            onClick={() => void send(starter.text)}
          >
            {starter.label}
          </Button>
        ))}
      </div>
    </section>
  );
}

/**
 * The first service added opens the plan, once a conversation: that is how a person learns
 * where the plan is. After that the count on the Plan button says it.
 */
function OpenPlanOnFirstAdd({ onOpen }: { onOpen: () => void }) {
  const { plan } = useCarePlan();
  const added = (plan?.needs ?? []).reduce((n, need) => n + (need.resources ?? []).length, 0);
  const done = useRef(false);
  useEffect(() => {
    if (added > 0 && !done.current) {
      done.current = true;
      onOpen();
    }
  }, [added, onOpen]);
  return null;
}

/**
 * Every add after the first says so: the row leaves the list, so a note at the bottom names
 * what went into the plan, with Undo. The first add opens the plan instead.
 */
function AddedToast({ onView }: { onView: () => void }) {
  const { plan, act } = useCarePlan();
  const entries = (plan?.needs ?? []).flatMap((need) => (need.resources ?? []).map((r) => ({ need: need.code, id: r.id, name: r.name })));
  const key = entries.map((e) => `${e.need}:${e.id}`).join('|');
  const seen = useRef<Set<string> | null>(null);
  const [toast, setToast] = useState<{ need: string; id: string; name: string } | null>(null);
  useEffect(() => {
    const now = new Set(entries.map((e) => `${e.need}:${e.id}`));
    const before = seen.current;
    seen.current = now;
    if (!before || before.size === 0) return; // the first add opens the plan
    const fresh = entries.find((e) => !before.has(`${e.need}:${e.id}`));
    if (!fresh) return;
    setToast(fresh);
    const timer = setTimeout(() => setToast(null), 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!toast) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl px-4 pt-2">
      <div role="status" data-testid="added-toast" className="toast flex w-full items-center gap-2 rounded-xl border border-brand/20 bg-white py-1 pr-1 pl-3 text-sm shadow-sm">
        <Check className="size-4 shrink-0 text-brand" aria-hidden="true" />
        <span className="min-w-0 truncate">
          Added to plan: <span className="font-medium">{toast.name}</span>
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            act({ type: 'remove', resource_id: toast.id, need_code: toast.need });
            setToast(null);
          }}
        >
          Undo
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-brand"
          onClick={() => {
            setToast(null);
            onView();
          }}
        >
          View plan
        </Button>
      </div>
    </div>
  );
}

/** The plan, folded away: a sheet from the bottom on a phone, from the right on a wide screen. */
function PlanSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent side="sheet" data-testid="care-plan-sheet" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Care plan</DialogTitle>
        <div aria-hidden="true" className="mx-auto h-1 w-10 shrink-0 rounded-full bg-border" />
        <CarePlanCard />
      </DialogContent>
    </Dialog>
  );
}

function Composer({ onViewPlan }: { onViewPlan: () => void }) {
  const { send, ready, hasMessages, running } = useCarePlan();
  const [text, setText] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  // Words sent before the agent is ready wait here and go the moment it is.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    if (!ready || !pending) return;
    const words = pending;
    setPending(null);
    void send(words);
  }, [ready, pending, send]);
  // The words stay confirmed while the agent works on them, and clear when it is done.
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running) setSent(null);
    wasRunning.current = running;
  }, [running]);
  return (
    <div className="glass-bar-top sticky bottom-0 z-10 pb-[env(safe-area-inset-bottom)]">
      <AddedToast onView={onViewPlan} />
      {sent && (
        <p role="status" data-testid="composer-sent" className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 pt-2 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin text-brand motion-reduce:animate-none" aria-hidden="true" />
          <span className="min-w-0 truncate">
            Got it: <span className="font-medium text-foreground">“{sent}”</span>
          </span>
        </p>
      )}
      <form
        className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          const words = text.trim();
          if (!words) return;
          setText('');
          setSent(words);
          if (ready) void send(words);
          else setPending(words);
        }}
      >
        <label htmlFor="composer" className="sr-only">
          Your message
        </label>
        <input
          id="composer"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={hasMessages ? 'Say more' : 'Describe a situation'}
          autoComplete="off"
          enterKeyHint="send"
          className="min-h-11 min-w-0 flex-1 rounded-full border border-white/80 bg-white/80 px-4 shadow-[inset_0_1px_2px_rgb(15_23_42/0.06)] text-base focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:text-sm"
        />
        <Button type="submit" aria-label="Send" disabled={!text.trim()} className="size-11 shrink-0 rounded-full p-0">
          <ArrowUp className="size-4" aria-hidden="true" />
        </Button>
      </form>
    </div>
  );
}

function Story() {
  const { hasMessages } = useCarePlan();
  return (
    <main aria-label="Story" className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 pb-16">
      {hasMessages ? (
        <>
          <Situation />
          <EmergencySlot />
          <Stage />
        </>
      ) : (
        <Intro />
      )}
    </main>
  );
}

/**
 * Start over. One tap, no question asked: the examples are a tap away, and a confirm step
 * would slow down the case this is for. It does nothing until there is something to clear.
 */
function NewChatButton({ onNewChat }: { onNewChat: () => void }) {
  const { agent } = useAgent({ agentId: AGENT_ID });
  const { hasMessages } = useCarePlan();
  return (
    <Button
      variant="outline"
      disabled={!hasMessages}
      aria-label="New chat"
      title="Start over. The care plan is cleared."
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

/** The plan, closed: a count that rises as services are added, so adding shows without opening it. */
function PlanButton({ onOpen }: { onOpen: () => void }) {
  const { plan } = useCarePlan();
  const { own } = splitNeeds(plan);
  const added = own.reduce((n, need) => n + (need.resources ?? []).length, 0);
  const summary = `${own.length} ${own.length === 1 ? 'need' : 'needs'}, ${added} ${added === 1 ? 'service' : 'services'} added`;
  return (
    <>
      <Button variant="outline" onClick={onOpen} aria-label={`Care plan: ${summary}`} data-testid="open-care-plan" className="shrink-0">
        <ClipboardList className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">Plan</span>
        <span
          key={added}
          aria-hidden="true"
          data-testid="plan-count"
          className={cn(
            'flex min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums',
            added > 0 ? 'count-pop bg-brand text-brand-foreground' : 'bg-muted text-muted-foreground',
          )}
        >
          {added}
        </span>
      </Button>
      <span className="sr-only" role="status">{summary}</span>
    </>
  );
}

export function CarePlanApp() {
  // A new chat is a new conversation thread on the agent server too, not only an empty
  // screen: the old care plan must not come back. Giving the provider a new key drops the
  // agent with its thread, its messages and its shared state, and builds a fresh one.
  const [chat, setChat] = useState(0);
  const [planOpen, setPlanOpen] = useState(false);
  const openPlan = useCallback(() => setPlanOpen(true), []);
  return (
    <CopilotKitProvider key={chat} runtimeUrl="/api/copilotkit" agentId={AGENT_ID} showDevConsole={false} enableInspector={false}>
      <CarePlanProvider>
        <HighlightProvider>
        <ViewProvider>
          <div className="flex min-h-dvh flex-col pt-[env(safe-area-inset-top)]">
            <header className="glass-bar sticky top-0 z-20">
              <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-4 py-2">
                <h1 className="min-w-0 flex-1 truncate text-base font-semibold">V2 care plan demo</h1>
                <PlanButton onOpen={() => setPlanOpen(true)} />
                <NewChatButton
                  onNewChat={() => {
                    setChat((n) => n + 1);
                    setPlanOpen(false);
                    window.scrollTo({ top: 0 });
                  }}
                />
              </div>
            </header>
            <Story />
            <Composer onViewPlan={openPlan} />
          </div>
          <PlanSheet open={planOpen} onOpenChange={setPlanOpen} />
          <OpenPlanOnFirstAdd onOpen={openPlan} />
        </ViewProvider>
        </HighlightProvider>
      </CarePlanProvider>
    </CopilotKitProvider>
  );
}
