'use client';

import { Check, ChevronDown, ExternalLink, MapPin, Phone, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { PlanNeed, Resource } from '@care-plan/ui-types';

import { needsInOrder } from '@/components/need-steps';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import { URGENCY_LABELS, listOf, splitNeeds, urgencyTone } from '@/lib/plan';
import { cn } from '@/lib/utils';

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;
/** How long a service the agent just put on the list says "New". */
const FRESH_MS = 8000;

/** "Covers Keeping My Home", from V2's matched_needs and the plan's labels. */
function fitOf(resource: Resource, needs: PlanNeed[]): string | null {
  const labels = (resource.matched_needs ?? []).map((code) => needs.find((n) => n.code === code)?.label).filter(Boolean);
  return labels.length ? `Covers ${labels.join(' and ')}` : null;
}

/**
 * Ids that arrived on the list in the last few seconds. The list is edited in place, so a
 * new service is marked rather than moving everything else.
 */
function useFresh(ids: string[]) {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const key = ids.join(',');
  useEffect(() => {
    const list = key ? key.split(',') : [];
    if (seen.current === null) {
      seen.current = new Set(list); // the first list is not "new": it is the list
      return;
    }
    const added = list.filter((id) => !seen.current!.has(id));
    list.forEach((id) => seen.current!.add(id));
    if (!added.length) return;
    setFresh(new Set(added));
    const timer = setTimeout(() => setFresh(new Set()), FRESH_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return fresh;
}

function ResultRow({
  resource,
  rank,
  need,
  needs,
  isNew,
}: {
  resource: Resource;
  rank: number;
  need: PlanNeed;
  needs: PlanNeed[];
  isNew: boolean;
}) {
  const { act, running } = useCarePlan();
  const [open, setOpen] = useState(false);
  const added = (need.resources ?? []).some((r) => r.id === resource.id);
  const fit = fitOf(resource, needs);
  return (
    <li
      data-testid="result"
      data-resource-id={resource.id}
      data-new={isNew ? 'true' : 'false'}
      className={cn(
        'flex gap-3 rounded-lg border bg-white p-3 transition-colors',
        isNew ? 'border-brand/50 bg-brand/5' : 'border-border',
        added && 'border-brand/40',
      )}
    >
      {/* The same number as the circle on the map. */}
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-foreground"
      >
        {rank}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-sm leading-snug font-semibold">
              <span className="sr-only">{rank}. </span>
              {resource.name}
            </h4>
            {resource.organization && <p className="text-xs text-muted-foreground">{resource.organization}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isNew && <Badge className="border-brand/40 text-brand">New</Badge>}
            <button
              type="button"
              aria-label={`Dismiss ${resource.name}`}
              disabled={running}
              onClick={() => act({ type: 'dismiss', resource_id: resource.id })}
              data-testid="result-dismiss"
              className="-mt-2 -mr-2 flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-50 md:mt-0 md:mr-0 md:size-7"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          {fit && <span className="text-brand">{fit}</span>}
          {resource.distance_miles != null && <span>{resource.distance_miles} mi</span>}
          {resource.phone && <span>{resource.phone}</span>}
        </p>
        {open && (
          <div className="flex flex-col gap-1 text-sm" data-testid="result-details">
            {resource.description && <p className="whitespace-pre-line">{resource.description}</p>}
            {resource.schedule && <p><span className="text-muted-foreground">Hours: </span>{resource.schedule}</p>}
            {resource.address && <p><span className="text-muted-foreground">Address: </span>{resource.address}</p>}
            {resource.attribution && <p className="text-xs text-muted-foreground">Source: {resource.attribution}</p>}
          </div>
        )}
        <div className="flex flex-wrap gap-2 pt-0.5">
          <Button
            size="sm"
            disabled={running || added}
            data-testid="result-add"
            onClick={() => act({ type: 'add', resource_id: resource.id, need_code: need.code })}
          >
            {added ? <Check className="size-3.5" aria-hidden="true" /> : <Plus className="size-3.5" aria-hidden="true" />}
            {added ? 'Added' : 'Add to plan'}
          </Button>
          {resource.phone && (
            <a href={telHref(resource.phone)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <Phone className="size-3.5" aria-hidden="true" />
              Call
            </a>
          )}
          {resource.directions_url && (
            <a href={resource.directions_url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <MapPin className="size-3.5" aria-hidden="true" />
              Directions
            </a>
          )}
          {resource.website && open && (
            <a href={resource.website} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <ExternalLink className="size-3.5" aria-hidden="true" />
              Website
            </a>
          )}
          <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Less' : 'Details'}
          </Button>
        </div>
      </div>
    </li>
  );
}

function NeedList({ need, needs, dismissed }: { need: PlanNeed; needs: PlanNeed[]; dismissed: string[] }) {
  const list = listOf(need, dismissed);
  const fresh = useFresh(list.map((r) => r.id));
  return (
    <ol className="flex flex-col gap-2" aria-label={`Services for ${need.label}, best first`}>
      {list.map((resource, i) => (
        <ResultRow key={resource.id} resource={resource} rank={i + 1} need={need} needs={needs} isNew={fresh.has(resource.id)} />
      ))}
    </ol>
  );
}

/**
 * The person's results: one prioritized list per need, which the agent edits (present_plan
 * sets each need's `shown`). It is drawn from the shared care plan in place, keyed by
 * service, so a new search reorders or adds to it instead of stacking another carousel in
 * the chat, and nothing jumps while the person adds services.
 *
 * The active need is on top. Needs that wait are named; needs that are done fold away with
 * their lists, which stay usable.
 */
export function ResultsList() {
  const { plan, running } = useCarePlan();
  const own = needsInOrder(splitNeeds(plan).own, plan?.danger ?? false);
  const words = (plan?.needs ?? []).find((n) => n.code === 'N-X');
  const active = own.find((n) => n.status === 'active') ?? (own.length ? undefined : words);
  const waiting = own.filter((n) => n.status === 'waiting');
  const done = own.filter((n) => n.status === 'done');
  const dismissed = plan?.dismissed ?? [];
  const needs = plan?.needs ?? [];

  if (!active && !done.length) {
    return (
      <div className="flex flex-col gap-2 p-4" data-testid="results-list" data-empty="true">
        <h2 className="text-base font-semibold">Your results</h2>
        <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
          {running ? 'Looking for services…' : 'Services show here, best first, as I find them. One need at a time.'}
        </p>
      </div>
    );
  }

  const activeList = listOf(active, dismissed);
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="results-list" data-need={active?.code ?? ''}>
      {active && (
        <section aria-labelledby="results-active" className="flex flex-col gap-2" data-testid="results-active" data-need={active.code}>
          <header className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="results-active" className="text-base font-semibold">{active.label}</h2>
              <Badge className={urgencyTone(active.urgency)}>{URGENCY_LABELS[active.urgency ?? 'U-X']}</Badge>
              {activeList.length > 0 && <span className="text-xs text-muted-foreground">{activeList.length} best matches</span>}
            </div>
            {active.query && (
              <p className="text-xs text-muted-foreground" data-testid="results-query">
                Searched for: <span className="font-medium text-foreground">{active.query}</span>
              </p>
            )}
          </header>
          {activeList.length ? (
            <NeedList need={active} needs={needs} dismissed={dismissed} />
          ) : (
            <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground" role="status">
              {running
                ? 'Looking for services…'
                : active.needs_place && !plan?.place && !plan?.place_declined
                  ? 'Waiting for your area: tell me a county, ZIP code or city.'
                  : 'No services on this list yet.'}
            </p>
          )}
        </section>
      )}

      {waiting.length > 0 && (
        <p className="text-sm text-muted-foreground" data-testid="results-waiting">
          <span className="font-medium text-foreground">Up next: </span>
          {waiting.map((n) => n.label).join(', ')}
        </p>
      )}

      {done.map((need) => {
        const count = (need.resources ?? []).length;
        return (
          <details key={need.code} className="group rounded-lg border border-border" data-testid="results-done" data-need={need.code}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm [&::-webkit-details-marker]:hidden">
              <span>
                <Check className="mr-1 inline size-3.5 text-brand" aria-hidden="true" />
                <span className="font-medium">{need.label}</span>
                <span className="text-muted-foreground"> · {count ? `${count} added` : 'nothing added'}</span>
              </span>
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="px-3 pb-3">
              <NeedList need={need} needs={needs} dismissed={dismissed} />
            </div>
          </details>
        );
      })}
    </div>
  );
}
