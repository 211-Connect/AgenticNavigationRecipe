import type { CarePlan, PlanNeed, Resource } from '@care-plan/ui-types';

export const URGENCY_LABELS: Record<string, string> = {
  'U-0': 'Immediate danger',
  'U-1': 'Today',
  'U-2': 'Deadline coming',
  'U-3': 'Ongoing',
  'U-4': 'Planning',
  'U-X': 'Not yet known',
};

/** Tailwind classes of an urgency badge: red for danger, warm for today, quiet for the rest. */
export function urgencyTone(urgency: string | undefined): string {
  if (urgency === 'U-0') return 'border-red-700 bg-red-50 text-red-700';
  if (urgency === 'U-1') return 'border-orange-400 bg-orange-50 text-orange-900';
  if (urgency === 'U-2') return 'border-amber-400 bg-amber-50 text-amber-900';
  return 'border-border bg-muted text-muted-foreground';
}

/** Needs the person can see as their own: V2's unconfirmed guesses are listed apart. */
export function splitNeeds(plan: CarePlan | undefined): { own: PlanNeed[]; guessed: PlanNeed[] } {
  const needs = (plan?.needs ?? []).filter((n) => n.code !== 'N-X');
  return {
    own: needs.filter((n) => n.origin !== 'v2_inferred'),
    guessed: needs.filter((n) => n.origin === 'v2_inferred'),
  };
}

/** The services of a need's list, in the agent's order (`need.shown`), from its pool. */
export function listOf(need: PlanNeed | undefined, dismissed: string[] = []): Resource[] {
  if (!need) return [];
  const pool = new Map((need.candidates ?? []).map((c) => [c.id, c]));
  const gone = new Set(dismissed);
  return (need.shown ?? []).flatMap((id) => (pool.has(id) && !gone.has(id) ? [pool.get(id)!] : []));
}

/** One service on a list, with every location it is offered at. */
export type ServiceGroup = {
  key: string;
  /** Its place on the list, from 1. */
  rank: number;
  /** The location the list shows: the one the person picked, else the closest, else the agent's. */
  chosen: Resource;
  /** Every location of the service in the pool, the chosen one first. */
  locations: Resource[];
  /** The person picked this location (not code, not the agent). */
  picked: boolean;
};

/**
 * A need's list as services, not locations. V2 returns one hit per location, so a service
 * offered at four places is four hits; here it is one row with four locations. The agent's
 * order (`shown`) ranks the services.
 */
export function groupsOf(need: PlanNeed | undefined, dismissed: string[] = []): ServiceGroup[] {
  if (!need) return [];
  const gone = new Set(dismissed);
  const pool = (need.candidates ?? []).filter((c) => !gone.has(c.id));
  const keyOf = (r: Resource) => r.service_key || r.id;
  const groups: ServiceGroup[] = [];
  const seen = new Set<string>();
  for (const resource of listOf(need, dismissed)) {
    const key = keyOf(resource);
    if (seen.has(key)) continue;
    seen.add(key);
    const all = pool.filter((r) => keyOf(r) === key);
    const pickedId = need.picked?.[key];
    const byDistance = all.filter((r) => r.distance_miles != null).sort((a, b) => a.distance_miles! - b.distance_miles!);
    const chosen = all.find((r) => r.id === pickedId) ?? byDistance[0] ?? resource;
    groups.push({ key, rank: groups.length + 1, chosen, locations: [chosen, ...all.filter((r) => r.id !== chosen.id)], picked: Boolean(pickedId && chosen.id === pickedId) });
  }
  return groups;
}

/** A location as a person names it: its city, else its own name, else "Virtual". */
export function placeOf(resource: Resource): string {
  const city = resource.address?.split(',').slice(-2, -1)[0]?.trim();
  return city || resource.location_name || (resource.virtual ? 'Virtual' : 'Location');
}

function resourceLines(resource: Resource): string[] {
  return [
    `  - ${resource.name}${resource.organization ? ` (${resource.organization})` : ''}`,
    ...(resource.phone ? [`    Phone: ${resource.phone}`] : []),
    ...(resource.address ? [`    Address: ${resource.address}`] : []),
    ...(resource.virtual ? ['    Virtual: no location to visit'] : []),
    ...(resource.schedule ? [`    Hours: ${resource.schedule}`] : []),
  ];
}

/** The plan as plain text, for "Copy as text". Case notes stay out: they are the agent's own. */
export function planAsText(plan: CarePlan | undefined): string {
  const { own } = splitNeeds(plan);
  if (own.length === 0) return 'Care plan: nothing added yet.';
  const lines = ['Care plan', ''];
  for (const need of own) {
    lines.push(`${need.label} - ${URGENCY_LABELS[need.urgency ?? 'U-X']}`);
    const resources = need.resources ?? [];
    if (resources.length === 0) lines.push('  (no service added yet)');
    for (const resource of resources) lines.push(...resourceLines(resource));
    lines.push('');
  }
  lines.push('These are referrals, not eligibility decisions. Call first to confirm.');
  return lines.join('\n');
}
