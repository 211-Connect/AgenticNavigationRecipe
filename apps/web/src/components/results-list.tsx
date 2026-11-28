'use client';

import { Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Code, Expand, ExternalLink, FileText, MapPin, MapPinned, MonitorSmartphone, Phone, Plus, Search, TriangleAlert, Users, DollarSign, X } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';

import type { PlanNeed, Resource, SearchSignal } from '@care-plan/ui-types';

import { ResourceDetailsSheet } from '@/components/resource-details';
import { Button, buttonVariants } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import { useHighlight } from '@/lib/highlight';
import { telHref } from '@/lib/details';
import { groupsOf, placeOf, type ServiceGroup } from '@/lib/plan';
import { cn } from '@/lib/utils';
import { factsOf, reasonsOf, searchOf, type Fact, type Reason } from '@/lib/why';

/** How long a service the agent just put on the list is marked new. */
const FRESH_MS = 8000;

/** Ids that arrived on the list in the last few seconds: marked, so nothing else moves. */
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

const REASON_ICON: Record<Reason['kind'], React.ReactNode> = {
  need: <Check className="size-3" aria-hidden="true" />,
  also: <Plus className="size-3" aria-hidden="true" />,
  distance: <MapPin className="size-3" aria-hidden="true" />,
  virtual: <MonitorSmartphone className="size-3" aria-hidden="true" />,
  area: <MapPinned className="size-3" aria-hidden="true" />,
  ages: <Users className="size-3" aria-hidden="true" />,
};

/** Why this service is on the list: the needs V2 matched it to, where it is, who it serves. */
function WhyChips({ reasons }: { reasons: Reason[] }) {
  if (!reasons.length) return null;
  return (
    <ul aria-label="Why it was picked" className="flex flex-wrap gap-1" data-testid="result-why">
      {reasons.map((r) => (
        <li
          key={`${r.kind}-${r.label}`}
          title={r.detail}
          data-kind={r.kind}
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs',
            r.kind === 'need' ? 'bg-brand/10 font-medium text-brand' : r.kind === 'also' ? 'bg-brand/5 text-brand' : 'bg-muted text-muted-foreground',
          )}
        >
          {REASON_ICON[r.kind]}
          {r.label}
          <span className="sr-only">: {r.detail}</span>
        </li>
      ))}
    </ul>
  );
}

const FACT_ICON: Record<Fact['kind'], React.ReactNode> = {
  alert: <TriangleAlert className="size-3 shrink-0" aria-hidden="true" />,
  outside: <MapPinned className="size-3 shrink-0" aria-hidden="true" />,
  also: <Plus className="size-3 shrink-0" aria-hidden="true" />,
  hours: <Clock className="size-3 shrink-0" aria-hidden="true" />,
  fees: <DollarSign className="size-3 shrink-0" aria-hidden="true" />,
  ages: <Users className="size-3 shrink-0" aria-hidden="true" />,
};

/** The closed row's one line of facts: each cut to fit, the whole text on hover. */
function RowFacts({ facts }: { facts: Fact[] }) {
  if (!facts.length) return null;
  return (
    <span className="mt-1 flex gap-x-3 overflow-hidden text-xs text-muted-foreground" data-testid="result-facts">
      {facts.map((f) => (
        <span
          key={f.kind}
          title={f.detail}
          data-kind={f.kind}
          className={cn(
            'inline-flex max-w-[16rem] min-w-0 items-center gap-1 whitespace-nowrap',
            f.kind === 'alert' && 'shrink-0 font-medium text-amber-800',
            f.kind === 'outside' && 'text-amber-800',
            f.kind === 'also' && 'text-brand',
          )}
        >
          {FACT_ICON[f.kind]}
          <span className="truncate">{f.label}</span>
          {f.label !== f.detail && <span className="sr-only">: {f.detail}</span>}
        </span>
      ))}
    </span>
  );
}

/** Call is a tel: link and Directions a maps link; neither goes through the agent. */
function CallAndDirections({ resource }: { resource: Resource }) {
  return (
    <>
      {resource.phone && (
        <a href={telHref(resource.phone)} title={resource.phone} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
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
    </>
  );
}

function LocationPicker({ group, need }: { group: ServiceGroup; need: PlanNeed }) {
  const { act, running } = useCarePlan();
  return (
    <fieldset className="flex flex-col gap-1.5" data-testid="result-locations">
      <legend className="mb-1 text-xs font-medium text-muted-foreground">{group.locations.length} locations</legend>
      <div className="flex flex-wrap gap-1.5">
        {/* A fixed order (by place), so a tap changes only the colour, never the order. */}
        {[...group.locations].sort((a, b) => placeOf(a).localeCompare(placeOf(b)) || a.id.localeCompare(b.id)).map((location) => {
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
                on ? 'border-brand bg-brand/10 text-brand' : 'border-border bg-white/70 hover:bg-white',
              )}
            >
              {placeOf(location)}
              {location.distance_miles != null && <span className="text-muted-foreground tabular-nums"> · {location.distance_miles} mi</span>}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * One service. Closed, it is a number, a name, where and how far, and a line of facts (a notice,
 * hours, cost, who it serves): enough to choose by.
 * Open (one at a time, from the row or its pin), it says why it was picked and what to do.
 */
function ResultRow({ group, need, needs, isNew }: { group: ServiceGroup; need: PlanNeed; needs: PlanNeed[]; isNew: boolean }) {
  const { act, running } = useCarePlan();
  const { id: highlighted, setId, selected, select } = useHighlight();
  const resource = group.chosen;
  const open = selected === group.key;
  const addedHere = (need.resources ?? []).some((r) => r.id === resource.id);
  const addedElsewhere = !addedHere && (need.resources ?? []).some((r) => group.locations.some((l) => l.id === r.id));
  const lit = highlighted != null && group.locations.some((l) => l.id === highlighted);
  const showOrg = resource.organization && !resource.name.includes(resource.organization);
  const [details, setDetails] = useState(false);
  const where = !resource.virtual && resource.address ? placeOf(resource) : null;
  const facts = factsOf(resource, need, needs);
  const addButton = (after?: () => void) => (
    <Button
      size="sm"
      disabled={running || addedHere}
      data-testid="result-add"
      onClick={() => {
        after?.();
        act({ type: 'add', resource_id: resource.id, need_code: need.code });
      }}
    >
      {addedHere ? <Check className="size-3.5" aria-hidden="true" /> : <Plus className="size-3.5" aria-hidden="true" />}
      {addedHere ? 'Added' : addedElsewhere ? 'Add this location' : 'Add to plan'}
    </Button>
  );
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
        'glass-tile rounded-xl border transition-colors motion-reduce:transition-none',
        open ? 'border-brand/50' : 'border-white/80',
        lit && !open && 'ring-2 ring-brand/40',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${group.rank}. ${resource.name}${resource.virtual ? ', virtual' : resource.distance_miles != null ? `, ${resource.distance_miles} miles` : ''}${addedHere ? ', added' : ''}`}
        data-testid="result-open"
        onClick={() => {
          select(open ? null : group.key);
          setId(resource.id);
        }}
        className="flex min-h-14 w-full items-start gap-3 rounded-lg p-3 text-left focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
      >
        {/* The same number as the pin; a virtual service has no pin, so its number is an outline. */}
        <span
          aria-hidden="true"
          className={cn(
            'mt-px flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
            resource.virtual ? 'border-2 border-dashed border-brand text-brand' : 'bg-brand text-brand-foreground',
          )}
        >
          {group.rank}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm leading-snug font-semibold">{resource.name}</span>
          {(showOrg || where) && (
            <span className="block truncate text-xs text-muted-foreground">{[showOrg ? resource.organization : null, where].filter(Boolean).join(' · ')}</span>
          )}
          <RowFacts facts={open ? facts.filter((f) => f.kind !== 'also') : facts} />
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 self-stretch text-xs">
          {resource.virtual ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="result-virtual">
              <MonitorSmartphone className="size-3" aria-hidden="true" />
              Virtual
            </span>
          ) : resource.distance_miles != null ? (
            <span className="font-semibold tabular-nums">{resource.distance_miles} mi</span>
          ) : null}
          {addedHere ? (
            <span className="inline-flex items-center gap-0.5 font-medium text-brand">
              <Check className="size-3" aria-hidden="true" />
              Added
            </span>
          ) : isNew ? (
            <span className="font-medium text-brand">New</span>
          ) : null}
          <ChevronDown
            aria-hidden="true"
            className={cn('mt-auto size-4 text-muted-foreground/70 transition-transform motion-reduce:transition-none', open && 'rotate-180')}
          />
        </span>
      </button>

      {open && (
        <div className="flex flex-col gap-3 px-3 pb-3 pl-12 text-sm" data-testid="result-details">
          <WhyChips reasons={reasonsOf(resource, need, needs).filter((r) => r.kind === 'need' || r.kind === 'also' || r.kind === 'area')} />
          {resource.description && <p className="line-clamp-2 text-muted-foreground" title={resource.description}>{resource.description}</p>}
          {group.locations.length > 1 && <LocationPicker group={group} need={need} />}
          {((resource.address && !resource.virtual) || resource.attribution) && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              {resource.address && !resource.virtual && (<><dt className="text-muted-foreground">Address</dt><dd data-testid="result-address">{resource.address}</dd></>)}
              {resource.attribution && (<><dt className="text-muted-foreground">Source</dt><dd className="text-muted-foreground">{resource.attribution}</dd></>)}
            </dl>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {addButton()}
            <CallAndDirections resource={resource} />
            <Button variant="ghost" size="sm" data-testid="result-more" onClick={() => setDetails(true)} className="text-brand">
              <FileText className="size-3.5" aria-hidden="true" />
              All details
            </Button>
            {resource.website && (
              <a href={resource.website} target="_blank" rel="noreferrer" aria-label="Website" title="Website" className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'min-w-11 md:min-w-8' })}>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={running}
              data-testid="result-dismiss"
              aria-label={`Not a fit: ${resource.name}`}
              title="Not a fit"
              onClick={() => act({ type: 'dismiss', resource_id: resource.id })}
              className="ml-auto min-w-11 text-muted-foreground md:min-w-8"
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
      <ResourceDetailsSheet resource={resource} open={details} onOpenChange={setDetails}>
        {/* Adding closes the sheet: the first add opens the plan, which shows it. */}
        {addButton(() => setDetails(false))}
        <CallAndDirections resource={resource} />
      </ResourceDetailsSheet>
    </li>
  );
}

type Sort = 'best' | 'near';
const NEAR_MILES = 5;
const PAGE = 10;

/** A toggle in the order row: a tap changes its colour only. */
function Toggle({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        'min-h-11 rounded-lg border px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-8',
        on ? 'border-brand bg-brand/10 text-brand' : 'border-white/80 bg-white/60 text-muted-foreground hover:bg-white',
      )}
    >
      {children}
    </button>
  );
}

/** A need's list, best first or nearest first. The numbers stay the agent's order, as on the map. */
export function NeedResults({ need, more = false }: { need: PlanNeed; more?: boolean }) {
  const { plan, calls, act, running } = useCarePlan();
  const total = searchOf(need, plan, calls).total;
  const shownCount = (need.shown ?? []).length;
  // One "Show more" at the end; it goes once V2 has no more to give.
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const exhausted = askedAt !== null && !running && shownCount <= askedAt;
  // V2's next page only when the agent kept a full page: then more may fit. When it kept
  // fewer, it already turned the rest down.
  const canMore = more && total != null && shownCount >= PAGE && shownCount < Math.min(total, 60) && !exhausted;
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<Sort>('best');
  const [inPerson, setInPerson] = useState(false);
  const [near, setNear] = useState(false);
  // A service added to the plan leaves the list: the plan holds it. Taken out of the plan,
  // it comes back at its number.
  const added = new Set((need.resources ?? []).map((r) => r.id));
  const groups = groupsOf(need, plan?.dismissed ?? []).filter((g) => !g.locations.some((l) => added.has(l.id)));
  const fresh = useFresh(groups.map((g) => g.key));
  const far = (g: ServiceGroup) => (g.chosen.virtual || g.chosen.distance_miles == null ? Infinity : g.chosen.distance_miles);
  const canSort = groups.filter((g) => g.chosen.distance_miles != null).length > 1;
  // A filter is offered only when it would change the list.
  const virtual = groups.filter((g) => g.chosen.virtual).length;
  const canInPerson = virtual > 0 && virtual < groups.length;
  const close = groups.filter((g) => far(g) <= NEAR_MILES).length;
  const canNear = close > 0 && close < groups.length;
  const kept = groups.filter((g) => (!inPerson || !g.chosen.virtual) && (!near || far(g) <= NEAR_MILES));
  const sorted = sort === 'near' ? [...kept].sort((a, b) => far(a) - far(b) || a.rank - b.rank) : kept;
  // After a widened search, two groups, in the order the agent judged: the right kind of
  // help (wherever it is) and near, more general help that can help or connect them.
  const grouped = sorted.some((g) => g.section === 'nearby');
  const order: ('exact' | 'nearby')[] = need.lead === 'nearby' ? ['nearby', 'exact'] : ['exact', 'nearby'];
  const shown = grouped ? order.flatMap((s) => sorted.filter((g) => g.section === s)) : sorted;
  // Ten at a time. The numbers stay the list's, as on the map.
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const loadingPage = page >= pages && running;
  const current = Math.min(page, loadingPage ? page : pages - 1);
  const pageRows = shown.slice(current * PAGE, current * PAGE + PAGE);
  const from = pageRows.length ? current * PAGE + 1 : 0;
  const to = current * PAGE + pageRows.length;
  return (
    <div className="flex flex-col gap-2">
      {(canSort || canInPerson || canNear) && (
      <div className="flex flex-wrap items-center gap-1.5">
      {canSort && (
        <div role="group" aria-label="Order" className="flex rounded-lg bg-slate-900/5 p-0.5 text-xs font-medium" data-testid="sort">
          {(['best', 'near'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={sort === value}
              data-testid={`sort-${value}`}
              onClick={() => setSort(value)}
              className={cn(
                'min-h-11 rounded-md px-3 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-7',
                sort === value ? 'bg-white shadow-sm' : 'text-muted-foreground',
              )}
            >
              {value === 'best' ? 'Best match' : 'Nearest'}
            </button>
          ))}
        </div>
      )}
      {canInPerson && <Toggle on={inPerson} onClick={() => setInPerson((v) => !v)} testId="filter-in-person">In person</Toggle>}
      {canNear && <Toggle on={near} onClick={() => setNear((v) => !v)} testId="filter-near">Within {NEAR_MILES} mi</Toggle>}
      </div>
      )}
      {shown.length === 0 && groups.length > 0 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          None match
          <Button variant="link" size="sm" className="px-0" onClick={() => { setInPerson(false); setNear(false); }}>Clear</Button>
        </p>
      )}
      <ol className="flex flex-col gap-2" aria-label={`Services for ${need.label}`}>
        {/* Keyed by service, not location: picking another location does not remount the row. */}
        {pageRows.map((group, i) => (
          <Fragment key={group.key}>
            {grouped && (i === 0 || pageRows[i - 1].section !== group.section) && (
              <li aria-hidden="true" data-testid={`group-${group.section}`} className="flex items-center gap-1.5 px-1 pt-2 text-xs font-medium text-muted-foreground first:pt-0">
                {group.section === 'nearby' ? <MapPin className="size-3.5" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
                {group.section === 'nearby' ? 'Close by: may help, or connect you with someone who can' : 'The help you asked for, if you can travel or call'}
              </li>
            )}
            <ResultRow group={group} need={need} needs={plan?.needs ?? []} isNew={fresh.has(group.key)} />
          </Fragment>
        ))}
        {loadingPage && [0, 1, 2].map((i) => (
          <li key={i} aria-hidden="true" className="glass-tile flex h-14 items-center gap-3 rounded-xl px-3">
            <span className="skeleton size-6 shrink-0 rounded-full" />
            <span className="skeleton h-3 w-1/2 rounded-full" />
          </li>
        ))}
      </ol>
      {(pages > 1 || canMore) && (
        <nav aria-label="Pages" className="flex items-center justify-center gap-1 text-sm" data-testid="pager">
          <Button variant="ghost" size="sm" aria-label="Previous page" className="min-w-11" disabled={current === 0} onClick={() => setPage(current - 1)}>
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <span className="min-w-28 text-center text-muted-foreground tabular-nums" data-testid="pager-range">
            {from}–{to} of {shown.length}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Next page"
            data-testid="pager-next"
            className="min-w-11"
            disabled={loadingPage || (current >= pages - 1 && !canMore)}
            onClick={() => {
              if (current >= pages - 1) {
                // Past what is loaded: V2's next page, in code.
                setAskedAt(shownCount);
                act({ type: 'show_more', resource_id: '', need_code: need.code });
              }
              setPage(current + 1);
            }}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  );
}

/** How V2 was asked, in one quiet line. "API" shows the call itself, so a viewer can run it. */
/** The latest widening or service-gap signal for a need, if its search needed one. */
export function signalOf(plan: { signals?: SearchSignal[] } | undefined, code: string): SearchSignal | undefined {
  return [...(plan?.signals ?? [])].reverse().find((s) => s.need_code === code);
}

export function SearchLine({ need, count }: { need: PlanNeed; count?: number }) {
  const { plan, calls } = useCarePlan();
  const [api, setApi] = useState(false);
  const facts = searchOf(need, plan, calls);
  const signal = signalOf(plan, need.code);
  const added = new Set((need.resources ?? []).map((r) => r.id));
  const kept = groupsOf(need, plan?.dismissed ?? []).filter((g) => !g.locations.some((l) => added.has(l.id))).length;
  if (!facts.query && !facts.url) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Search className="size-3.5 shrink-0" aria-hidden="true" />
        {facts.query && <span className="font-medium text-foreground" data-testid="results-query">{facts.query}</span>}
        {/* Urgency only when the person said it: "not yet known" tells them nothing. */}
        {facts.urgency !== 'U-X' && (
          <span className="before:mr-2 before:content-['·']" title={`Urgency ${facts.urgency}`}>{facts.urgencyLabel}</span>
        )}
        {facts.total != null && (
          <span
            className="tabular-nums before:mr-2 before:content-['·']"
            title="What the agent kept as possibly relevant, of what V2 returned"
            data-testid="results-count"
          >
            {signal?.kind === 'service_gap' ? `${kept} that may refer you on` : `${kept} relevant`}
            {facts.total > kept ? ` · from ${facts.total} results` : ''}
          </span>
        )}
        {signal?.kind === 'widened' && (
          <span
            className="inline-flex items-center gap-1 text-brand before:mr-1 before:text-muted-foreground before:content-['·']"
            title={`Found by widening: ${(signal.steps ?? []).join('; ')}`}
            data-testid="search-widened"
          >
            <Expand className="size-3" aria-hidden="true" />
            Widened
          </span>
        )}
        {facts.weak && (
          <span className="inline-flex items-center gap-1 text-amber-800 before:mr-1 before:text-muted-foreground before:content-['·']">
            <TriangleAlert className="size-3" aria-hidden="true" />
            Weak match
          </span>
        )}
        {facts.url && (
          <button
            type="button"
            aria-pressed={api}
            aria-controls="results-api"
            title="Show the V2 call"
            onClick={() => setApi((a) => !a)}
            className={cn('ml-auto inline-flex min-h-11 items-center gap-1 rounded-md px-2 font-medium focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-7', api ? 'bg-brand/10 text-brand ring-1 ring-brand/30' : 'hover:bg-white/70')}
          >
            <Code className="size-3.5" aria-hidden="true" />
            API
          </button>
        )}
      </p>
      {api && facts.url && (
        <code id="results-api" data-testid="results-api" className="block rounded-md bg-muted p-2 font-mono text-[11px] leading-snug break-all">
          GET {facts.url}
        </code>
      )}
    </div>
  );
}
