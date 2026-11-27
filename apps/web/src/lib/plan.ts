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

const URGENCY_ORDER = ['U-0', 'U-1', 'U-2', 'U-3', 'U-4', 'U-X'];

/** The order the agent works in (plan_ops.refocus): done, the active need, then most urgent first. */
export function needsInOrder(needs: PlanNeed[], danger = false): PlanNeed[] {
  const rank = (need: PlanNeed) => [
    need.status === 'done' ? 0 : need.status === 'active' ? 1 : 2,
    danger && need.code.startsWith('N-SAF') ? 0 : 1,
    URGENCY_ORDER.indexOf(need.urgency ?? 'U-X'),
    needs.indexOf(need),
  ];
  return [...needs].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x.reduce((d, v, i) => d || v - y[i], 0);
  });
}

/** Dot colour of an urgency that changes the order; null for the ones that do not. */
export function urgencyDot(urgency: string | undefined): string | null {
  if (urgency === 'U-0') return 'bg-red-700';
  if (urgency === 'U-1') return 'bg-orange-500';
  if (urgency === 'U-2') return 'bg-amber-500';
  return null;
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
  // The exact matches, then the nearby group a widened search added.
  const ids = [...new Set([...(need.shown ?? []), ...(need.nearby ?? [])])];
  return ids.flatMap((id) => (pool.has(id) && !gone.has(id) ? [pool.get(id)!] : []));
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
  /** `nearby`: in the group of near, more general help a widened search added. */
  section: 'exact' | 'nearby';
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
    const nearby = new Set(need.nearby ?? []);
    const section = all.some((r) => nearby.has(r.id)) && !all.some((r) => (need.shown ?? []).includes(r.id)) ? 'nearby' : 'exact';
    groups.push({ key, rank: groups.length + 1, chosen, locations: [chosen, ...all.filter((r) => r.id !== chosen.id)], picked: Boolean(pickedId && chosen.id === pickedId), section });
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

/** How SUNE read the conversation, as lines: each need with its codes and V2's echo, then the person. */
export function suneLines(plan: CarePlan | undefined): string[] {
  const { own } = splitNeeds(plan);
  const echo = (e?: { source: string; state: string; confidence?: number | null } | null) =>
    e ? ` (${e.source}, ${e.state}${typeof e.confidence === 'number' ? `, ${Math.round(e.confidence * 100)}%` : ''})` : '';
  const lines = own.map((n) => `${n.label}: ${n.code} · ${n.urgency ?? 'U-X'} ${URGENCY_LABELS[n.urgency ?? 'U-X']}${echo(n.intent)}`);
  const stance = [plan?.stance_relationship, plan?.stance_direction].filter(Boolean) as { code: string; label: string }[];
  if (stance.length) lines.push(`Who is asking: ${stance.map((s) => `${s.label} (${s.code})`).join(', ')}`);
  for (const c of plan?.characteristics ?? []) lines.push(`${c.label}${c.value ? `: ${c.value}` : ''} (${c.code})`);
  if (plan?.place?.label) lines.push(`Area: ${plan.place.label}${plan.place.region?.length ? ` (${plan.place.region.join(', ')})` : ''}`);
  return lines;
}

/** The plan as plain text, for sharing. `said`: the person's words, to open it with. */
export function planAsText(plan: CarePlan | undefined, said: string[] = [], session?: string | null): string {
  const { own } = splitNeeds(plan);
  if (own.length === 0) return 'Care plan: nothing added yet.';
  const lines = ['Care plan', ''];
  if (said.length) {
    lines.push('The ask', ...said.map((s) => `  "${s}"`), '');
    lines.push('How SUNE read it', ...suneLines(plan).map((l) => `  ${l}`), '');
  }
  for (const need of own) {
    lines.push(`${need.label} - ${URGENCY_LABELS[need.urgency ?? 'U-X']}`);
    const resources = need.resources ?? [];
    if (resources.length === 0) lines.push('  (no service added yet)');
    for (const resource of resources) lines.push(...resourceLines(resource));
    lines.push('');
  }
  if (session) lines.push(`To go on with a person, call 211 and give this session ID: ${session}`, '');
  lines.push('These are referrals, not eligibility decisions. Call first to confirm.');
  return lines.join('\n');
}
