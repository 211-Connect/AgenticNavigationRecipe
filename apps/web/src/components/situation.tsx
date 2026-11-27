'use client';

import { Braces, Check, Loader2 } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';

import type { CodeNote, IntentEcho, PlanNeed } from '@care-plan/ui-types';

import { useCarePlan } from '@/lib/care-plan-context';
import { URGENCY_LABELS, splitNeeds } from '@/lib/plan';
import { cardsOf, linesOf } from '@/lib/story';
import { cn } from '@/lib/utils';
import { useView } from '@/lib/view';

const CODE = 'font-mono text-[11px] opacity-75';

const echoText = (echo?: IntentEcho | null) =>
  echo ? `${echo.source} · ${echo.state}${typeof echo.confidence === 'number' ? ` ${Math.round(echo.confidence * 100)}%` : ''}` : '';

const noteText = (n: CodeNote) => (n.value ? `${n.label}: ${n.value}` : n.label);

/**
 * One need as a step. The active one is filled; a done one can be opened again to see its
 * list; one still to come waits its turn (the agent works them in order).
 */
function NeedStep({ need, codes, viewing }: { need: PlanNeed; codes: boolean; viewing: boolean }) {
  const { view } = useView();
  const { act, running } = useCarePlan();
  const status = need.status ?? 'waiting';
  // Said only when the person said it.
  const urgency = need.urgency && need.urgency !== 'U-X' ? URGENCY_LABELS[need.urgency] : null;
  return (
    <li data-testid="need-step" data-need={need.code} data-status={status} aria-current={status === 'active' ? 'step' : undefined}>
      <button
        type="button"
        aria-pressed={viewing}
        onClick={() => {
          // A done need opens its list again. One that waits becomes the one worked now: at
          // once, or when the search going now is done (its list is kept either way).
          if (status === 'waiting') act({ type: 'focus_need', resource_id: '', need_code: need.code });
          view(status === 'active' ? null : need.code);
        }}
        title={[need.code, urgency, need.intent ? echoText(need.intent) : null].filter(Boolean).join(' · ')}
        className={cn(
          'flex min-h-11 items-center gap-1.5 border-b-2 px-1 text-left text-sm focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-9',
          viewing ? 'border-brand text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
        )}
      >
        {need.label}
        {codes && <span className={CODE}>{need.code}</span>}
        {/* One fixed slot: done or searching shows here without moving the label. */}
        <span className="flex size-3.5 shrink-0 items-center justify-center text-brand" aria-hidden="true">
          {status === 'done' ? (
            <Check className="size-3.5" />
          ) : status === 'active' && running && !(need.shown ?? []).length ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          ) : null}
        </span>
        <span className="sr-only">
          {urgency ? `, ${urgency}` : ''}
          {status === 'active' ? ' (now)' : status === 'done' ? ' (done)' : ''}
        </span>
      </button>
    </li>
  );
}

/**
 * The top of the story: the person's words, and what SUNE made of them. The needs are the
 * steps of the rest of the page; the facts about the person stay one quiet line, and
 * "SUNE" shows the codes behind it all.
 */
export function Situation() {
  const { plan, messages, running, hold } = useCarePlan();
  useSyncExternalStore(hold.subscribe, hold.getVersion, hold.getVersion);
  const { viewed } = useView();
  const [codes, setCodes] = useState(false);
  const [open, setOpen] = useState(false);
  const said = linesOf(messages).filter((l) => l.role === 'user');
  if (said.length === 0) return null;
  const [first, ...typed] = said;
  // What the person tapped in follow-ups, once sent: kept here with their words, so an
  // answer never just disappears.
  const tapped = cardsOf(messages)
    .filter((card) => card.name === 'show_followups')
    .flatMap((card) =>
      ((card.args.questions as { id: string; stem: string; choices?: { label: string; value: string }[] }[] | undefined) ?? [])
        .filter((q) => hold.status(q.id) === 'sent')
        .flatMap((q) =>
          hold.picked(q.id).flatMap((value) => {
            const label = q.choices?.find((c) => c.value === value)?.label;
            return label ? [{ id: `${q.id}:${value}`, text: label, title: q.stem, index: card.index }] : [];
          }),
        ),
    );
  const typedAt = (id: string) => messages.findIndex((m) => m.id === id);
  // Words that became the place are said beside the need already; not twice.
  const placeLabel = (plan?.place?.label ?? '').toLowerCase();
  const more = [
    ...typed.filter((l) => !(placeLabel && placeLabel.includes(l.text.trim().toLowerCase()))).map((l) => ({ id: l.id, text: l.text, title: undefined as string | undefined, index: typedAt(l.id) })),
    ...tapped,
  ].sort((a, b) => a.index - b.index);

  const { own, guessed } = splitNeeds(plan);
  // The tabs keep the order the person said them in: only the underline moves.
  const active = own.find((n) => n.status === 'active');
  const shownCode = viewed ?? active?.code;
  const step = active ? own.indexOf(active) + 1 : own.length;

  const stance = [plan?.stance_relationship, plan?.stance_direction].filter(Boolean) as CodeNote[];
  const facts: { label: string; code?: string }[] = [
    ...(stance.length ? [{ label: stance.map((s) => s.label).join(' · '), code: stance.map((s) => s.code).join(' ') }] : []),
    ...(plan?.characteristics ?? []).map((n) => ({ label: noteText(n), code: n.code })),
    ...(active?.barriers ?? []).map((n) => ({ label: noteText(n), code: n.code })),
  ];

  return (
    <section id="said" aria-label="Your situation" className="scroll-mt-16 border-b border-border pb-5">
      <div data-testid="chapter-said">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="w-full text-left text-lg leading-snug font-medium text-balance focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
          data-testid="said-latest"
        >
          <span className={cn(!open && 'line-clamp-2')}>“{first.text}”</span>
        </button>
        {more.length > 0 && (
          <ol aria-label="What you added" className="mt-2 flex flex-wrap items-center gap-1.5 text-sm" data-testid="said-more">
            {more.map((line, i) => {
              const latest = i === more.length - 1;
              return (
                <li
                  key={line.id}
                  title={line.title}
                  className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5', latest ? 'bg-brand/10 font-medium text-brand' : 'bg-slate-900/5 text-muted-foreground')}
                >
                  {line.title && <Check className="size-3 shrink-0" aria-hidden="true" />}
                  {line.text}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div id="understood" className="mt-4 flex scroll-mt-16 flex-col gap-2" data-testid={own.length ? 'need-steps' : undefined}>
        {own.length === 0 ? (
          running && (
            <div role="status" aria-label="Reading what you said" className="flex min-h-11 items-end gap-x-6 overflow-hidden md:min-h-9">
              {[132, 172, 108].map((w, i) => (
                <span key={w} className="flex flex-col gap-2 pb-0">
                  <span className="skeleton h-3 rounded-full" style={{ width: w }} />
                  <span className={cn('h-0.5 rounded-full', i === 0 ? 'skeleton' : 'bg-transparent')} style={{ width: w }} />
                </span>
              ))}
            </div>
          )
        ) : (
          <>
            <div className="flex items-start gap-2">
              <ol aria-label="Your needs" className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1">
                {own.map((need) => (
                  <NeedStep key={need.code} need={need} codes={codes} viewing={need.code === shownCode} />
                ))}
              </ol>
              <button
                type="button"
                aria-pressed={codes}
                title="Show how SUNE read it"
                onClick={() => setCodes((c) => !c)}
                className={cn(
                  'inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-9',
                  codes ? 'bg-brand/10 text-brand ring-1 ring-brand/30' : 'hover:bg-white/70',
                )}
              >
                <Braces className="size-3.5" aria-hidden="true" />
                SUNE
              </button>
            </div>
            <span className="sr-only" data-testid="need-step-count">
              {active ? `Need ${step} of ${own.length}` : `All ${own.length} ${own.length === 1 ? 'need' : 'needs'} done`}
            </span>
            {codes && (facts.length > 0 || guessed.length > 0) && (
              <ul aria-label="What else SUNE read" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {facts.map((fact) => (
                  <li key={fact.label}>
                    {fact.label}
                    {fact.code && <span className={cn(CODE, 'ml-1')}>{fact.code}</span>}
                  </li>
                ))}
                {guessed.map((need) => (
                  <li key={need.code}>
                    V2 guessed {need.label} <span className={CODE}>{need.code}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
