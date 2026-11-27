'use client';

import { ArrowLeft, ArrowRight, Check, Expand, Loader2, MapPin, Search, TriangleAlert } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';

import { Handoff211 } from '@/components/handoff';
import { PlanReadyCard } from '@/components/plan-ready-card';
import { RefineCard } from '@/components/refine-card';
import { NeedResults, SearchLine, signalOf } from '@/components/results-list';
import { Questions, useQuestions } from '@/components/story';
import { Button } from '@/components/ui/button';
import { useCarePlan, type Activity } from '@/lib/care-plan-context';
import { cn } from '@/lib/utils';
import { mapData } from '@/lib/map-data';
import { groupsOf, needsInOrder, splitNeeds } from '@/lib/plan';
import { lastUserIndex, linesOf } from '@/lib/story';
import { useView } from '@/lib/view';

/** MapLibre needs a browser: the map loads on the page only. */
const CarePlanMap = dynamic(() => import('@/components/map/care-plan-map').then((m) => m.CarePlanMap), {
  ssr: false,
  loading: () => <div className="size-full bg-[#eef0f2]" aria-hidden="true" />,
});

/** A step as the trail says it once done: short, past tense. */
function doneText(step: Activity): string {
  if (step.kind === 'place') return step.text.replace(/^Looking up (.*)…$/, 'Looked up $1');
  if (step.kind === 'searching') return step.text.replace(/^Searching for/, 'Searched for');
  if (step.kind === 'widening') {
    if (step.scope === 'anywhere') return 'Searched farther away';
    if (step.scope === 'nearby') return 'Searched within 10 mi';
    return `Tried ${step.broad} nearby`;
  }
  if (step.kind === 'gap') return 'Nothing fits';
  if (step.kind === 'reassessed') return step.text.replace(/^Changed my read: /, 'Changed: ');
  return step.text;
}

/**
 * What the agent is doing and has done this turn, as a row of steps: each one as it
 * starts, the earlier ones ticked off. The current step is the last, live; "thinking"
 * steps show only while they are current.
 */
function ActivityTrail({ steps, running }: { steps: Activity[]; running: boolean }) {
  const shown = steps.filter((s, i) => s.kind !== 'thinking' || (running && i === steps.length - 1));
  if (!shown.length) return null;
  const current = running ? shown[shown.length - 1] : null;
  return (
    <ol aria-label="What the agent did" data-testid="agent-trail" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      {shown.map((step, i) => {
        const live = step === current;
        const end = step.kind === 'gap' || step.kind === 'found';
        return (
          <li
            key={`${i}-${step.kind}`}
            data-testid={live ? 'agent-activity' : undefined}
            data-kind={step.kind}
            className={cn(
              'toast inline-flex items-center gap-1 rounded-full px-2 py-0.5',
              live ? 'bg-brand/10 font-medium text-brand' : step.kind === 'gap' ? 'bg-amber-50 text-amber-900' : 'text-muted-foreground',
            )}
          >
            {live ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : end ? (
              step.kind === 'gap' ? <TriangleAlert className="size-3" aria-hidden="true" /> : <Check className="size-3" aria-hidden="true" />
            ) : (
              <Check className="size-3 opacity-60" aria-hidden="true" />
            )}
            {live ? step.text : doneText(step)}
          </li>
        );
      })}
    </ol>
  );
}

/** The trail, then its summary, folding to no height so the space goes to the agent's words. */
function TrailFold({ steps, running, phase, found, gap }: {
  steps: Activity[]; running: boolean; phase: 'live' | 'done' | 'gone'; found: boolean; gap: boolean;
}) {
  const open = phase === 'live';
  return (
    <div className="relative">
      <div
        aria-hidden={!open}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-500 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <ActivityTrail steps={steps} running={running} />
        </div>
      </div>
      {/* Only when the run ended on results: a run that ended on a question says nothing here. */}
      {phase === 'done' && steps.length > 0 && (found || gap) && (
        <p
          role="status"
          data-testid="results-ready"
          className={cn('fade-out-late flex items-center gap-1.5 text-sm font-medium', gap ? 'text-amber-800' : 'text-brand')}
        >
          {gap ? <TriangleAlert className="size-4" aria-hidden="true" /> : <Check className="check-pop size-4" aria-hidden="true" />}
          {gap ? 'Nothing fits' : 'Results found'}
        </p>
      )}
    </div>
  );
}

function Ghosts() {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="glass-tile flex h-14 items-center gap-3 rounded-xl px-3">
          <span className="skeleton size-6 shrink-0 rounded-full" />
          <span className="skeleton h-3 rounded-full" style={{ width: `${[52, 40, 46][i]}%` }} />
          <span className="skeleton ml-auto h-3 w-10 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/**
 * The need being worked, and only it. Its content changes in place, so the page does not
 * jump: the agent's question while it needs one, then the search, then the map and the
 * list to choose from. It ends on the next step.
 */
export function Stage() {
  const { plan, messages, running, act, activity, trail = [] } = useCarePlan();
  // The trail while the agent works; when it is done, one "Results found" that fades, and
  // the agent's own words take the space.
  const [phase, setPhase] = useState<'live' | 'done' | 'gone'>(running ? 'live' : 'gone');
  const wasRunning = useRef(running);
  useEffect(() => {
    if (running) {
      setPhase('live');
    } else if (wasRunning.current) {
      setPhase('done');
      const timer = setTimeout(() => setPhase('gone'), 1400);
      wasRunning.current = running;
      return () => clearTimeout(timer);
    }
    wasRunning.current = running;
  }, [running]);
  // Once a search had to widen (or found nothing), 211 is offered: once a need, until closed.
  const [closed211, setClosed211] = useState<string[]>([]);
  const [readyClosed, setReadyClosed] = useState(false);
  const { viewed, view } = useView();
  const questions = useQuestions();
  const own = needsInOrder(splitNeeds(plan).own, plan?.danger ?? false);
  const words = (plan?.needs ?? []).find((n) => n.code === 'N-X');
  const active = own.find((n) => n.status === 'active') ?? (own.length ? undefined : words);
  const need = (viewed ? own.find((n) => n.code === viewed) : undefined) ?? active;
  const isActive = Boolean(need && active && need.code === active.code);
  // A need that waits and has no list yet, opened while another loads: it starts when that
  // one is done. One that has a list shows it at once: nothing to wait for.
  const queued = Boolean(need && !isActive && need.status === 'waiting' && !(need.shown ?? []).length);
  // The next need to work: one that waits and has nothing in the plan yet. A covered need is
  // met; Next goes past it (as the agent does), and Finish ends when every need is.
  const next = own.find((n) => n.status === 'waiting' && !(n.resources ?? []).length);

  const last = lastUserIndex(messages);
  // A done need opened again gives way when the agent moves on or the person says more:
  // the need being worked, and its questions, come back into view.
  const lastId = last >= 0 ? messages[last].id : '';
  useEffect(() => {
    view(null);
  }, [plan?.focus, lastId, view]);
  const latest = linesOf(messages.slice(last + 1)).filter((l) => l.role === 'assistant').at(-1);
  // The agent's line is about the need it was working when it said it: shown under that
  // need only, so switching never puts one need's words under another.
  const saidFor = useRef(new Map<string, string | null>());
  if (latest && !saidFor.current.has(latest.id)) saidFor.current.set(latest.id, plan?.focus ?? null);
  const narration = latest && (saidFor.current.get(latest.id) ?? null) === (need?.code ?? plan?.focus ?? null) ? latest : undefined;
  const asking = isActive || !need ? questions : { place: undefined, followups: undefined };

  if (!need && !asking.place && !asking.followups && !narration && !running) return null;

  const waitingPlace = isActive && need?.needs_place && !plan?.place && !plan?.place_declined && !(need.shown ?? []).length;
  const count = need ? groupsOf(need, plan?.dismissed ?? []).length : 0;
  // The map shows the area too: a list of virtual services still has a place to show.
  const map = need && !queued ? mapData(plan, need.code) : null;
  // How far the search reaches: live while it widens, then as the last search went.
  const live = running && activity?.need_code === need?.code ? activity : null;
  const lastUrl = need?.v2_url ?? '';
  const signal = need ? signalOf(plan, need.code) : undefined;
  const wentWide = Boolean(plan?.place && lastUrl && !/[?&](region|coords)=/.test(lastUrl));
  const scope: 'place' | 'anywhere' = live ? (live.scope === 'place' ? 'place' : 'anywhere') : wentWide ? 'anywhere' : 'place';
  const broadNow = live
    ? live.broad ?? null
    : signal?.kind === 'widened' && (signal.steps ?? []).some((x) => x.startsWith('need:'))
      ? (signal.steps ?? []).find((x) => x.startsWith('need:'))?.split('→')[1]?.trim() ?? null
      : null;
  const showMap = Boolean(map && (map.sites.length > 0 || map.area));

  return (
    <section id="matched" aria-labelledby="stage-title" className="flex min-h-[60vh] scroll-mt-16 flex-col gap-4 pt-5">
      <header className="flex flex-col gap-1">
        {need ? (
          // The tab already names the need: the heading is for screen readers, and the line
          // under the tabs says only where, and whether this need is done or up next.
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="stage-title" className="sr-only">{need.label}</h2>
            {(plan?.place?.label || plan?.place_declined) && (
              <span className="inline-flex items-center gap-1 text-sm text-muted-foreground" data-testid="stage-place">
                <MapPin className="size-3.5" aria-hidden="true" />
                <span data-testid={plan?.place?.label ? 'need-steps-place' : undefined}>{plan?.place?.label ?? 'Anywhere'}</span>
              </span>
            )}
            {!isActive && (queued || need.status === 'done') && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground" data-testid="stage-status">
                {queued ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
                {queued ? 'Up next' : 'Done'}
              </span>
            )}
          </div>
        ) : (
          <h2 id="stage-title" className="sr-only">The agent</h2>
        )}
        {/* What the agent did, step by step, while it works. When it is done the trail folds
            away behind one "Results found", and its words take the space. */}
        {(isActive || !need) && (
          <TrailFold
            steps={trail.filter((s) => !need || !s.need_code || s.need_code === need.code)}
            running={running}
            phase={phase}
            found={count > 0}
            gap={need ? signalOf(plan, need.code)?.kind === 'service_gap' : false}
          />
        )}
        {narration || isActive || !need ? (
          narration ? (
            <p
              aria-live="polite"
              data-testid="narration"
              className={cn(
                'transition-[font-size,color] duration-300 motion-reduce:transition-none',
                running ? 'text-sm text-muted-foreground' : 'text-lg leading-snug font-medium text-foreground text-pretty',
              )}
            >
              {narration.text}
            </p>
          ) : null
        ) : null}
      </header>

      {/* The agent's questions have one place: under the need, ahead of the map and list. */}
      {(asking.place || asking.followups) && <Questions />}

      {queued && <Ghosts />}

      {need && !waitingPlace && !queued && (
        <div className="flex flex-col gap-3" data-testid="results-active" data-need={need.code}>
          <SearchLine need={need} />
          {signalOf(plan, need.code)?.kind === 'service_gap' && (
            <p role="status" data-testid="service-gap" className="flex items-start gap-2 rounded-xl border border-amber-300/70 bg-amber-50/80 px-3 py-2 text-sm text-amber-950">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                Nothing close fits, even searching wider. <span className="text-amber-800">Flagged as a possible service gap.</span>
              </span>
            </p>
          )}

          {showMap && (
            <section aria-label="Map" data-testid="map-pane" className="glass h-60 overflow-hidden rounded-2xl md:h-80">
              <CarePlanMap needCode={need?.code} scope={scope} broad={broadNow} />
            </section>
          )}
          {count > 0 ? (
            <NeedResults need={need} more={isActive} />
          ) : isActive && running ? (
            <Ghosts />
          ) : (
            <p className="flex items-center gap-1.5 rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground" role="status">
              <Search className="size-4 shrink-0" aria-hidden="true" />
              No matches
            </p>
          )}
        </div>
      )}

      {/* The corner holds one card: a ready plan first, then the refining questions, then the
          211 handoff after a widened search. Neither of the last two while a question waits
          under the need: one question to answer at a time. */}
      {!running && (plan?.ready && !readyClosed ? (
        <PlanReadyCard explore={questions.explore} onClose={() => setReadyClosed(true)} />
      ) : need && isActive && questions.refine ? (
        <RefineCard key={questions.refine.id} card={questions.refine} onClose={() => questions.dismiss(questions.refine!.id)} />
      ) : (
        need && isActive && !questions.inline && ['widened', 'service_gap'].includes(signalOf(plan, need.code)?.kind ?? '') && !closed211.includes(need.code) && (
          <Handoff211 onClose={() => setClosed211((c) => [...c, need.code])} />
        )
      ))}

      {need && !isActive && active && !queued && (
        <Button variant="outline" className="self-start" onClick={() => view(null)}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to {active.label}
        </Button>
      )}
      {isActive && need && need.code !== 'N-X' && !waitingPlace && (
        <Button
          variant={next ? 'default' : 'outline'}
          className="self-end"
          data-testid="next-need"
          disabled={running && count === 0}
          title={next ? `Done with ${need.label}. Start ${next.label}.` : `Done with ${need.label}.`}
          aria-label={next ? `Next need: ${next.label}` : 'Finish: done with every need'}
          onClick={() => act({ type: 'next_need', resource_id: '', need_code: need.code })}
        >
          {next ? (
            <>
              Next: <span className="max-w-56 truncate">{next.label}</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </>
          ) : (
            <>
              <Check className="size-4" aria-hidden="true" />
              Finish
            </>
          )}
        </Button>
      )}
    </section>
  );
}
