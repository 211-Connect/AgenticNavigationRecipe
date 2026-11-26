'use client';

import { Check, ChevronDown, ExternalLink, MapPin, MonitorSmartphone, Phone, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { PlanNeed, Resource } from '@care-plan/ui-types';

import { needsInOrder } from '@/components/need-steps';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import { useHighlight } from '@/lib/highlight';
import { URGENCY_LABELS, groupsOf, placeOf, splitNeeds, urgencyTone, type ServiceGroup } from '@/lib/plan';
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

function LocationPicker({ group, need }: { group: ServiceGroup; need: PlanNeed }) {
  const { act, running } = useCarePlan();
  return (
    <fieldset className="flex flex-col gap-1.5" data-testid="result-locations">
      <legend className="mb-1 text-xs font-medium">
        Offered at {group.locations.length} locations{group.picked ? '' : ': pick the easiest one to get to'}
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {group.locations.map((location) => {
          const on = location.id === group.chosen.id;
          return (
            <button
              key={location.id}
              type="button"
              aria-pressed={on}
              disabled={running}
              data-testid="result-location"
              data-resource-id={location.id}
              title={location.address ?? location.location_name ?? undefined}
              onClick={() => act({ type: 'pick_location', resource_id: location.id, need_code: need.code })}
              className={cn(
                'flex min-h-11 items-center gap-1 rounded-full border px-3 text-xs focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-8',
                on ? 'border-brand bg-brand/10 font-medium text-brand' : 'border-border bg-white hover:bg-muted',
              )}
            >
              {on && <Check className="size-3" aria-hidden="true" />}
              {placeOf(location)}
              {location.distance_miles != null && <span className="text-muted-foreground"> · {location.distance_miles} mi</span>}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function ResultRow({
  group,
  need,
  needs,
  isNew,
}: {
  group: ServiceGroup;
  need: PlanNeed;
  needs: PlanNeed[];
  isNew: boolean;
}) {
  const { act, running } = useCarePlan();
  const { id: highlighted, setId } = useHighlight();
  const [open, setOpen] = useState(false);
  const resource = group.chosen;
  const rank = group.rank;
  const addedHere = (need.resources ?? []).some((r) => r.id === resource.id);
  const addedElsewhere = !addedHere && (need.resources ?? []).some((r) => group.locations.some((l) => l.id === r.id));
  const fit = fitOf(resource, needs);
  const lit = highlighted != null && group.locations.some((l) => l.id === highlighted);
  return (
    <li
      data-testid="result"
      data-resource-id={resource.id}
      data-location-ids={group.locations.map((l) => l.id).join(' ')}
      data-new={isNew ? 'true' : 'false'}
      data-virtual={resource.virtual ? 'true' : 'false'}
      data-highlighted={lit ? 'true' : 'false'}
      onMouseEnter={() => setId(resource.id)}
      onMouseLeave={() => setId(null)}
      className={cn(
        'flex gap-3 rounded-lg border bg-white p-3 transition-colors',
        isNew ? 'border-brand/50 bg-brand/5' : 'border-border',
        addedHere && 'border-brand/40',
        lit && 'ring-2 ring-brand/60',
      )}
    >
      {/* The same number as the circle on the map; a virtual service has no circle, so its
          number is an outline, not a pin. */}
      <span
        aria-hidden="true"
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
          resource.virtual ? 'border-2 border-dashed border-brand text-brand' : 'bg-brand text-brand-foreground',
        )}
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
        {resource.virtual && (
          <p className="flex items-center gap-1.5 text-xs" data-testid="result-virtual">
            <Badge className="gap-1 border-brand/30 bg-brand/5 text-brand">
              <MonitorSmartphone className="size-3" aria-hidden="true" />
              Virtual
            </Badge>
            <span className="text-muted-foreground">No location to visit, so it is not on the map.</span>
          </p>
        )}
        <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          {fit && <span className="text-brand">{fit}</span>}
          {resource.distance_miles != null && <span>{resource.distance_miles} mi</span>}
          {resource.phone && <span>{resource.phone}</span>}
        </p>
        {(resource.address || resource.location_name) && !resource.virtual && (
          <p className="text-xs" data-testid="result-address">
            <MapPin className="mr-0.5 inline size-3 text-muted-foreground" aria-hidden="true" />
            {resource.address ?? resource.location_name}
          </p>
        )}
        {group.locations.length > 1 && <LocationPicker group={group} need={need} />}
        {open && (
          <div className="flex flex-col gap-1 text-sm" data-testid="result-details">
            {resource.description && <p className="whitespace-pre-line">{resource.description}</p>}
            {resource.schedule && <p><span className="text-muted-foreground">Hours: </span>{resource.schedule}</p>}
            {resource.address && <p><span className="text-muted-foreground">Address: </span>{resource.address}</p>}
            {resource.virtual && (
              <p>
                <span className="text-muted-foreground">Location: </span>
                Virtual{resource.location_note ? ` (${resource.location_note})` : ''}
              </p>
            )}
            {resource.attribution && <p className="text-xs text-muted-foreground">Source: {resource.attribution}</p>}
          </div>
        )}
        <div className="flex flex-wrap gap-2 pt-0.5">
          <Button
            size="sm"
            disabled={running || addedHere}
            data-testid="result-add"
            onClick={() => act({ type: 'add', resource_id: resource.id, need_code: need.code })}
          >
            {addedHere ? <Check className="size-3.5" aria-hidden="true" /> : <Plus className="size-3.5" aria-hidden="true" />}
            {addedHere ? 'Added' : addedElsewhere ? 'Add this location' : 'Add to plan'}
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
  const groups = groupsOf(need, dismissed);
  const fresh = useFresh(groups.map((g) => g.key));
  return (
    <ol className="flex flex-col gap-2" aria-label={`Services for ${need.label}, best first`}>
      {/* Keyed by service, not location: picking another location does not remount the row. */}
      {groups.map((group) => (
        <ResultRow key={group.key} group={group} need={need} needs={needs} isNew={fresh.has(group.key)} />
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

  const activeList = groupsOf(active, dismissed);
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