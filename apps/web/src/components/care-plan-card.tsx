'use client';

import { ChevronDown, ClipboardCopy, Trash2 } from 'lucide-react';
import { useState } from 'react';

import type { CodeNote, IntentEcho, V2Call } from '@care-plan/ui-types';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { URGENCY_LABELS, planAsText, splitNeeds, urgencyTone } from '@/lib/plan';
import { useCarePlan } from '@/lib/use-care-plan';

/** V2's intent echo: who set the value, and whether V2 uses it or would ask about it. */
function Echo({ echo, what }: { echo?: IntentEcho | null; what: string }) {
  if (!echo) return null;
  return (
    <Badge
      className="font-normal text-muted-foreground"
      title={`V2 echoed this ${what} as ${echo.source}, ${echo.state}`}
      data-testid="intent-echo"
    >
      {echo.source} · {echo.state}
      {typeof echo.confidence === 'number' && ` · ${Math.round(echo.confidence * 100)}%`}
    </Badge>
  );
}

function CodeChip({ note }: { note: CodeNote }) {
  return (
    <li>
      <Badge className="font-normal" title={note.detail ?? undefined}>
        {note.label}
        {note.value && `: ${note.value}`}
        {note.sensitive && <span className="text-muted-foreground"> (sensitive)</span>}
      </Badge>
    </li>
  );
}

const PURPOSE: Record<string, string> = {
  emergency_check: "Emergency check (the person's own words)",
  search: 'Search',
  place_lookup: 'Place lookup (Regions)',
  place_outline: 'Area outline (Regions)',
};

const STATUS: Record<string, string> = { active: 'Now', waiting: 'Up next', done: 'Done' };

function V2Calls({ calls }: { calls: V2Call[] }) {
  if (calls.length === 0) return null;
  return (
    <details className="group rounded-lg border border-border p-3 text-sm" data-testid="v2-calls">
      <summary className="-my-2 flex min-h-11 cursor-pointer list-none items-center justify-between font-semibold md:my-0 md:min-h-0 [&::-webkit-details-marker]:hidden">
        V2 calls ({calls.length})
        <ChevronDown className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        Every call the agent made. A URL holds no key: add your own <code>x-api-key</code> header to rerun it.
      </p>
      <ol className="mt-2 flex flex-col gap-2">
        {calls.map((call, i) => (
          <li key={`${call.url}-${i}`} className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-1.5 text-xs">
              <Badge className={call.status === 200 ? '' : 'border-red-700 text-red-700'}>{call.status}</Badge>
              <span className="font-medium">
                {PURPOSE[call.purpose ?? 'search'] ?? 'Search'}
              </span>
              {call.total != null && <span className="text-muted-foreground">{call.total} found</span>}
              {call.weak_match && <span className="text-muted-foreground">weak match</span>}
            </span>
            <code className="block rounded bg-muted p-2 text-[11px] leading-snug break-all">GET {call.url}</code>
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * The care plan: shared agent state, drawn in place. Each need has an urgency badge and the
 * resources the person added under it. Stance and eligibility are extracted and shown, but
 * V2 does not read them yet, so they are marked coming soon.
 */
export function CarePlanCard() {
  const { plan, calls, act, running } = useCarePlan();
  const [copied, setCopied] = useState(false);
  const { own, guessed } = splitNeeds(plan);
  const about = [plan?.stance_direction, plan?.stance_relationship, ...(plan?.characteristics ?? [])].filter(
    (note): note is CodeNote => Boolean(note),
  );
  const barriers = own.flatMap((need) => need.barriers ?? []);
  const notes = plan?.case_notes ?? [];

  const copy = async () => {
    await navigator.clipboard.writeText(planAsText(plan));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <aside aria-label="Care plan" className="flex flex-col gap-4" data-testid="care-plan">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Care plan</h2>
        <Button variant="outline" size="sm" onClick={copy} disabled={own.length === 0}>
          <ClipboardCopy className="size-3.5" aria-hidden="true" />
          {copied ? 'Copied' : 'Copy as text'}
        </Button>
      </div>

      {(plan?.place?.label || plan?.place_declined) && (
        <p className="text-sm" data-testid="plan-place">
          <span className="font-semibold">Area: </span>
          {plan?.place?.label ?? 'not given (searching without a place)'}
          {plan?.place?.region?.length ? <span className="text-xs text-muted-foreground"> · {plan.place.region.join(', ')}</span> : null}
        </p>
      )}

      {own.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
          Describe a situation in the chat. The needs the agent hears appear here, with the services you add.
        </p>
      )}

      <ul className="flex flex-col gap-3">
        {own.map((need) => (
          <li key={need.code} className="rounded-lg border border-border p-3" data-testid="plan-need" data-need={need.code}>
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-sm font-semibold">{need.label}</h3>
              <Badge className={urgencyTone(need.urgency)}>{URGENCY_LABELS[need.urgency ?? 'U-X']}</Badge>
              <Echo echo={need.intent} what="need" />
              {need.status && (
                <Badge className={need.status === 'active' ? 'border-brand text-brand' : 'font-normal text-muted-foreground'} data-testid="need-status">
                  {STATUS[need.status]}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {need.code}
              {need.origin === 'answer' && ' · you picked this'}
            </p>
            {(need.resources ?? []).length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">No service added yet.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5">
                {(need.resources ?? []).map((resource) => (
                  <li
                    key={resource.id}
                    className="flex items-start justify-between gap-2 rounded-md bg-muted p-2 text-sm"
                    data-testid="plan-resource"
                  >
                    <span className="min-w-0">
                      <span className="block font-medium">{resource.name}</span>
                      {resource.phone && <span className="block text-xs text-muted-foreground">{resource.phone}</span>}
                      {(resource.matched_needs ?? []).length > 1 && (
                        <span className="block text-xs text-muted-foreground">Covers more than one of your needs</span>
                      )}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${resource.name} from ${need.label}`}
                      disabled={running}
                      onClick={() => act({ type: 'remove', resource_id: resource.id, need_code: need.code })}
                      className="-my-1 -mr-1 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-white focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-50 md:m-0 md:size-7"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>

      {guessed.length > 0 && (
        <section aria-label="What the search service guessed" className="text-sm">
          <h3 className="font-semibold">The search service guessed</h3>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {guessed.map((need) => (
              <li key={need.code} className="flex items-center gap-1">
                <Badge className="font-normal">{need.label}</Badge>
                <Echo echo={need.intent} what="need" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {(about.length > 0 || barriers.length > 0) && (
        <section aria-label="About the person" className="text-sm">
          <h3 className="flex items-center gap-2 font-semibold">
            Also heard
            <Badge className="border-dashed font-normal text-muted-foreground">coming soon: not sent to V2 yet</Badge>
          </h3>
          <ul className="mt-1.5 flex flex-wrap gap-1.5" data-testid="coming-soon">
            {about.map((note) => (<CodeChip key={`${note.code}-${note.value}`} note={note} />))}
            {barriers.map((note, i) => (<CodeChip key={`${note.code}-${i}`} note={note} />))}
          </ul>
        </section>
      )}

      {notes.length > 0 && (
        <section aria-label="Case notes" className="text-sm">
          <h3 className="font-semibold">Case notes</h3>
          <p className="text-xs text-muted-foreground">Kept in this session only. Never sent to search.</p>
          <ul className="mt-1.5 list-disc pl-5" data-testid="case-notes">
            {notes.map((note) => (<li key={note.text}>{note.text}</li>))}
          </ul>
        </section>
      )}

      <V2Calls calls={calls} />
      <p className="text-xs text-muted-foreground">Results are referrals, not eligibility decisions.</p>
    </aside>
  );
}
