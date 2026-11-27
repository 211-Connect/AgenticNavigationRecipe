'use client';

import { ChevronDown, ClipboardCopy, FileDown, Mail, MessageSquare, Undo2 } from 'lucide-react';
import { useState } from 'react';

import type { CodeNote, IntentEcho, Resource } from '@care-plan/ui-types';

import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { URGENCY_LABELS, planAsText, splitNeeds, urgencyTone } from '@/lib/plan';
import { useCarePlan } from '@/lib/use-care-plan';
import { cn } from '@/lib/utils';
import { downloadPlanPdf } from '@/lib/download-plan-pdf';
import { linesOf } from '@/lib/story';
import { shortSession } from '@/components/handoff';
import { ResourceDetailsSheet } from '@/components/resource-details';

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

const STATUS: Record<string, string> = { active: 'Now', waiting: 'Up next', done: 'Done' };

/** A service in the plan: its name opens the full record. */
function PlanResourceName({ resource }: { resource: Resource }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="plan-resource-details"
        title="See the full details"
        className="-my-1 flex min-h-11 items-center text-left font-medium underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:my-0 md:block md:min-h-0"
      >
        {resource.name}
      </button>
      <ResourceDetailsSheet resource={resource} open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * The care plan: shared agent state, drawn in place. Each need has an urgency badge and the
 * resources the person added under it. Stance and eligibility are extracted and shown, but
 * V2 does not read them yet, so they are marked coming soon.
 */
export function CarePlanCard() {
  const { plan, act, running, messages, sessionId } = useCarePlan();
  const session = shortSession(sessionId);
  const said = linesOf(messages).filter((l) => l.role === 'user').map((l) => l.text);
  const [copied, setCopied] = useState(false);
  const [making, setMaking] = useState(false);
  const { own, guessed } = splitNeeds(plan);
  const notes = plan?.case_notes ?? [];

  const copy = async () => {
    await navigator.clipboard.writeText(planAsText(plan, said, session));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const direction = plan?.stance_direction;
  const relationship = plan?.stance_relationship;
  const traits = plan?.characteristics ?? [];
  const added = own.reduce((n, need) => n + (need.resources ?? []).length, 0);

  return (
    <div aria-label="Care plan" className="flex flex-col gap-3" data-testid="care-plan">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Care plan</h2>
      </div>
      {/* Share: the person's own mail or messages app, with the plan written in, or a page
          to print or save as a PDF. Nothing is sent from here. */}
      <div role="group" aria-label="Share the plan" className="flex flex-wrap gap-1.5" data-testid="plan-share">
        <a
          href={`mailto:?subject=${encodeURIComponent('Care plan')}&body=${encodeURIComponent(planAsText(plan, said, session))}`}
          aria-disabled={added === 0}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), added === 0 && 'pointer-events-none opacity-50')}
        >
          <Mail className="size-3.5" aria-hidden="true" />
          Email
        </a>
        <a
          href={`sms:?&body=${encodeURIComponent(planAsText(plan, said, session))}`}
          aria-disabled={added === 0}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), added === 0 && 'pointer-events-none opacity-50')}
        >
          <MessageSquare className="size-3.5" aria-hidden="true" />
          Text
        </a>
        <Button
          variant="outline"
          size="sm"
          data-testid="plan-pdf"
          onClick={async () => {
            setMaking(true);
            try {
              await downloadPlanPdf(plan, said, session);
            } finally {
              setMaking(false);
            }
          }}
          disabled={added === 0 || making}
        >
          <FileDown className="size-3.5" aria-hidden="true" />
          {making ? 'Making PDF…' : 'PDF'}
        </Button>
        <Button variant="outline" size="sm" onClick={copy} disabled={added === 0}>
          <ClipboardCopy className="size-3.5" aria-hidden="true" />
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <ul className="glass-tile flex flex-col divide-y divide-slate-900/5 rounded-xl border border-white/80">
        {own.map((need) => (
          <li key={need.code} className="flex flex-col gap-2 p-3" data-testid="plan-need" data-need={need.code}>
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-sm font-semibold">{need.label}</h3>
              {need.urgency && need.urgency !== 'U-X' && (
                <Badge className={urgencyTone(need.urgency)} data-testid="need-urgency">{URGENCY_LABELS[need.urgency]}</Badge>
              )}
              {need.status && (
                <Badge className={need.status === 'active' ? 'border-brand text-brand' : 'font-normal text-muted-foreground'} data-testid="need-status">
                  {STATUS[need.status]}
                </Badge>
              )}
            </div>
            {(need.resources ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing added</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {(need.resources ?? []).map((resource) => (
                  <li key={resource.id} className="flex items-start justify-between gap-2 rounded-md bg-muted p-2 text-sm" data-testid="plan-resource">
                    <span className="min-w-0">
                      <PlanResourceName resource={resource} />
                      {(resource.location_name || resource.phone) && (
                        <span className="block text-xs text-muted-foreground">
                          {[resource.location_name, resource.phone].filter(Boolean).join(' · ')}
                        </span>
                      )}
                      {resource.virtual && <span className="block text-xs text-muted-foreground">Virtual</span>}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${resource.name} from ${need.label}`}
                      title="Put back in the list"
                      disabled={running}
                      onClick={() => act({ type: 'remove', resource_id: resource.id, need_code: need.code })}
                      className="-my-1 -mr-1 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-white focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-50 md:m-0 md:size-7"
                    >
                      <Undo2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>


      {/* What the API saw: the codes behind the story, folded away. */}
      <details className="group rounded-lg border border-border p-3 text-sm" data-testid="behind-scenes">
        <summary className="-my-2 flex min-h-11 cursor-pointer list-none items-center justify-between font-semibold md:my-0 md:min-h-0 [&::-webkit-details-marker]:hidden">
          Behind the scenes
          <ChevronDown className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <div className="mt-3 flex flex-col gap-4">
          <section aria-label="SUNE codes" className="flex flex-col gap-1.5">
            <h4 className="text-xs font-medium text-muted-foreground">SUNE</h4>
            <ul className="flex flex-col gap-1">
              {own.map((need) => (
                <li key={need.code} className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs">{need.code}</span>
                  <span className="font-mono text-xs text-muted-foreground">{need.urgency ?? 'U-X'}</span>
                  <Echo echo={need.intent} what="need" />
                  <Echo echo={need.urgency_intent} what="urgency" />
                  {need.origin === 'answer' && <span className="text-xs text-muted-foreground">you picked this</span>}
                  {(need.barriers ?? []).length > 0 && (
                    <ul className="flex flex-wrap gap-1.5" data-testid="need-barriers">
                      {(need.barriers ?? []).map((note, i) => (<CodeChip key={`${note.code}-${i}`} note={note} />))}
                    </ul>
                  )}
                </li>
              ))}
              {guessed.map((need) => (
                <li key={need.code} className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                  <span className="font-mono text-xs">{need.code}</span>
                  <span className="text-xs">V2 guessed: {need.label}</span>
                  <Echo echo={need.intent} what="need" />
                </li>
              ))}
            </ul>
          </section>

          {(direction || relationship || traits.length > 0 || plan?.place?.label || plan?.place_declined) && (
            <section aria-labelledby="plan-person" className="flex flex-col gap-1.5" data-testid="plan-person">
              <div className="flex items-center gap-2">
                <h4 id="plan-person" className="text-xs font-medium text-muted-foreground">The person</h4>
                {(direction || relationship || traits.length > 0) && (
                  <Badge className="border-dashed font-normal text-muted-foreground" title="Recorded from the conversation; V2 does not read stance or eligibility yet">
                    Not sent to V2
                  </Badge>
                )}
              </div>
              {(direction || relationship) && (
                <p data-testid="plan-stance">{[relationship?.label, direction?.label].filter(Boolean).join(' · ')}</p>
              )}
              {traits.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" data-testid="coming-soon">
                  {traits.map((note) => (<CodeChip key={`${note.code}-${note.value}`} note={note} />))}
                </ul>
              )}
              {(plan?.place?.label || plan?.place_declined) && (
                <p data-testid="plan-place">
                  {plan?.place?.label ?? 'No place'}
                  {plan?.place?.region?.length ? <span className="font-mono text-xs text-muted-foreground"> · {plan.place.region.join(', ')}</span> : null}
                </p>
              )}
            </section>
          )}

          {(plan?.signals ?? []).length > 0 && (
            <section aria-labelledby="plan-signals" className="flex flex-col gap-1.5" data-testid="plan-signals">
              <h4 id="plan-signals" className="text-xs font-medium text-muted-foreground">Search signals</h4>
              <ul className="flex flex-col gap-1">
                {(plan?.signals ?? []).map((s) => (
                  <li key={`${s.kind}-${s.need_code}-${s.place ?? ''}`} data-kind={s.kind} className="flex flex-col">
                    <span className="flex items-center gap-1.5">
                      <Badge className={s.kind === 'service_gap' ? 'border-amber-300 bg-amber-50 text-amber-900' : s.kind === 'reassessed' ? 'border-violet-300 bg-violet-50 text-violet-900' : 'border-brand/30 text-brand'}>
                        {s.kind === 'service_gap' ? 'Possible service gap' : s.kind === 'reassessed' ? 'Reassessed' : 'Widened'}
                      </Badge>
                      {s.judged_by === 'agent' && s.kind !== 'reassessed' && (
                        <span className="text-[11px] text-muted-foreground" title="The agent read the results and judged them">judged by the agent</span>
                      )}
                      <span className="font-medium">{s.need_label}</span>
                      <span className="font-mono text-xs text-muted-foreground">{s.need_code}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {[s.place, ...(s.steps ?? [])].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {notes.length > 0 && (
            <section aria-labelledby="plan-notes" className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <h4 id="plan-notes" className="text-xs font-medium text-muted-foreground">Case notes</h4>
                <Badge className="border-dashed font-normal text-muted-foreground" title="What no SUNE code holds. Kept for the whole conversation.">
                  Never sent to V2
                </Badge>
              </div>
              <ul className="list-disc pl-5" data-testid="case-notes">
                {notes.map((note) => (<li key={note.text}>{note.text}</li>))}
              </ul>
            </section>
          )}
        </div>
      </details>

      <p className="text-xs text-muted-foreground">Referrals, not eligibility decisions.</p>
    </div>
  );
}
