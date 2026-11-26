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

function resourceLines(resource: Resource): string[] {
  return [
    `  - ${resource.name}${resource.organization ? ` (${resource.organization})` : ''}`,
    ...(resource.phone ? [`    Phone: ${resource.phone}`] : []),
    ...(resource.address ? [`    Address: ${resource.address}`] : []),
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
