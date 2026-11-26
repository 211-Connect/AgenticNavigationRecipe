'use client';

import { ArrowLeft, ArrowRight, Check, Loader2, MapPin, Search } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useEffect, useRef } from 'react';

import { NeedResults, SearchLine } from '@/components/results-list';
import { Questions, useQuestions } from '@/components/story';
import { Button } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import { mapData } from '@/lib/map-data';
import { groupsOf, needsInOrder, splitNeeds } from '@/lib/plan';
import { lastUserIndex, linesOf } from '@/lib/story';
import { useView } from '@/lib/view';

/** MapLibre needs a browser: the map loads on the page only. */
const CarePlanMap = dynamic(() => import('@/components/map/care-plan-map').then((m) => m.CarePlanMap), {
  ssr: false,
  loading: () => <div className="size-full bg-[#eef0f2]" aria-hidden="true" />,
});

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
  const { plan, messages, running, act } = useCarePlan();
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
  const next = own.find((n) => n.status === 'waiting');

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
  const showMap = Boolean(map && (map.sites.length > 0 || map.area));

  return (
    <section id="matched" aria-labelledby="stage-title" className="flex min-h-[60vh] scroll-mt-16 flex-col gap-4 pt-5">
      <header className="flex flex-col gap-1">
        {need ? (
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="stage-title" className="text-xl font-semibold text-balance">{need.label}</h2>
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
        {narration || isActive || !need ? (
          narration ? (
            <p className="text-sm text-muted-foreground" aria-live="polite" data-testid="narration">{narration.text}</p>
          ) : null
        ) : null}
      </header>

      {/* The agent's questions have one place: under the need, ahead of the map and list. */}
      {(asking.place || asking.followups) && <Questions />}

      {queued && <Ghosts />}

      {need && !waitingPlace && !queued && (
        <div className="flex flex-col gap-3" data-testid="results-active" data-need={need.code}>
          <SearchLine need={need} />
          {showMap && (
            <section aria-label="Map" data-testid="map-pane" className="glass h-60 overflow-hidden rounded-2xl md:h-80">
              <CarePlanMap needCode={need?.code} />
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
