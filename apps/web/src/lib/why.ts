import type { CarePlan, PlanNeed, Resource, V2Call } from '@care-plan/ui-types';

import { hoursLines, plain } from '@/lib/details';
import { URGENCY_LABELS } from '@/lib/plan';

/** One reason a service is on a need's list. Only facts V2 sent: nothing is guessed. */
export type Reason = {
  kind: 'need' | 'also' | 'distance' | 'virtual' | 'area' | 'ages';
  label: string;
  /** The longer form, for a tooltip and screen readers. */
  detail: string;
};

export function agesOf(resource: Resource): string | null {
  const { minimum_age: min, maximum_age: max } = resource;
  if (min != null && max != null) return `Ages ${min}–${max}`;
  if (min != null) return `Ages ${min}+`;
  if (max != null) return `Up to age ${max}`;
  return null;
}

/**
 * Why a service was picked for a need: the SUNE needs V2 matched it to (the active one
 * first), then where it is, then who it serves.
 */
export function reasonsOf(resource: Resource, need: PlanNeed, needs: PlanNeed[]): Reason[] {
  const out: Reason[] = [];
  const matched = resource.matched_needs ?? [];
  const labelOf = (code: string) => needs.find((n) => n.code === code)?.label ?? code;
  if (matched.includes(need.code)) {
    out.push({ kind: 'need', label: need.label, detail: `V2 matched it to SUNE ${need.code}` });
  }
  for (const code of matched) {
    if (code !== need.code) out.push({ kind: 'also', label: labelOf(code), detail: `Also matches SUNE ${code}` });
  }
  if (resource.virtual) {
    out.push({ kind: 'virtual', label: 'Virtual', detail: resource.location_note || 'No location to visit' });
  } else if (resource.distance_miles != null) {
    out.push({ kind: 'distance', label: `${resource.distance_miles} mi`, detail: `${resource.distance_miles} miles from your area` });
  }
  // No pin, but a service area: whether it covers the person's area (code checked the outline).
  if (resource.serves_area === true) {
    out.push({ kind: 'area', label: 'Serves your area', detail: 'Its service area covers your area' });
  } else if (resource.serves_area === false) {
    out.push({ kind: 'area', label: 'Outside your area', detail: 'Its service area does not cover your area. It may still help, or refer you on.' });
  }
  const ages = agesOf(resource);
  if (ages) out.push({ kind: 'ages', label: ages, detail: `Serves ${ages.toLowerCase()}` });
  return out;
}

/** One fact a closed row shows, so a person can tell at a glance whether a service fits. */
export type Fact = {
  kind: 'alert' | 'outside' | 'also' | 'hours' | 'fees' | 'ages';
  label: string;
  /** The whole text, for a tooltip and screen readers. */
  detail: string;
};

/** How many facts a closed row shows after a notice: past three it stops being a glance. */
const ROW_FACTS = 3;

/**
 * What a closed row says beside the name: a notice first (a closed waitlist decides
 * everything), then whether it serves the area, the other needs it meets, hours, cost and
 * ages. Only what the record says, cut to a line; the details sheet has the rest.
 */
export function factsOf(resource: Resource, need: PlanNeed, needs: PlanNeed[]): Fact[] {
  const d = resource.details;
  const out: Fact[] = [];
  const alert = plain(d?.alert);
  if (alert) out.push({ kind: 'alert', label: 'Notice', detail: alert });
  if (resource.serves_area === false) {
    out.push({ kind: 'outside', label: 'Outside your area', detail: 'Its service area does not cover your area. It may still help, or refer you on.' });
  }
  const also = (resource.matched_needs ?? []).filter((c) => c !== need.code).map((c) => needs.find((n) => n.code === c)?.label ?? c);
  if (also.length) out.push({ kind: 'also', label: `Also: ${also.join(', ')}`, detail: `Also helps with ${also.join(', ')}` });
  const hours = hoursLines(d?.hours ?? resource.schedule);
  if (hours.length) out.push({ kind: 'hours', label: hours.length > 1 ? `${hours[0]} +${hours.length - 1}` : hours[0], detail: hours.join('; ') });
  const fees = plain(d?.fees).split('\n')[0];
  if (fees) out.push({ kind: 'fees', label: fees, detail: plain(d?.fees) });
  const ages = agesOf(resource);
  if (ages) out.push({ kind: 'ages', label: ages, detail: `Serves ${ages.toLowerCase()}` });
  const lead = out[0]?.kind === 'alert' ? 1 : 0;
  return out.slice(0, lead + ROW_FACTS);
}

/** How V2 was asked for a need's list: the inputs of its latest search call. */
export type SearchFacts = {
  query: string | null;
  urgency: string;
  urgencyLabel: string;
  place: string | null;
  total: number | null;
  weak: boolean;
  url: string | null;
};

export function searchOf(need: PlanNeed, plan: CarePlan | undefined, calls: V2Call[]): SearchFacts {
  const call = [...calls].reverse().find((c) => c.purpose === 'search' && (c.needs ?? []).includes(need.code));
  const urgency = need.urgency ?? 'U-X';
  return {
    query: need.query ?? call?.query ?? null,
    urgency,
    urgencyLabel: URGENCY_LABELS[urgency],
    place: plan?.place?.label ?? null,
    total: call?.total ?? null,
    weak: Boolean(call?.weak_match),
    url: call?.url ?? need.v2_url ?? null,
  };
}
