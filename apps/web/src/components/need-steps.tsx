'use client';

import { ArrowRight, Check, MapPin } from 'lucide-react';

import type { PlanNeed } from '@care-plan/ui-types';

import { Button } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import { splitNeeds } from '@/lib/plan';
import { cn } from '@/lib/utils';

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

/**
 * One need at a time. The needs the agent heard, in the order it works through them, and
 * the button that moves on. "Next need" is a card action: held while a run goes, then the
 * agent starts the next need with no new words (and asks where first, if it is met near
 * the person).
 */
export function NeedSteps() {
  const { plan, act } = useCarePlan();
  const own = needsInOrder(splitNeeds(plan).own, plan?.danger ?? false);
  if (own.length === 0) return null;
  const active = own.find((n) => n.status === 'active');
  const next = own.find((n) => n.status === 'waiting');
  const step = active ? own.indexOf(active) + 1 : own.length;
  const place = plan?.place?.label;
  return (
    <nav
      aria-label="Your needs, one at a time"
      data-testid="need-steps"
      className="flex items-center gap-2 border-b border-border bg-muted/50 px-4 py-2"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-xs text-muted-foreground" data-testid="need-step-count">
          {active ? `Need ${step} of ${own.length}` : `All ${own.length} ${own.length === 1 ? 'need' : 'needs'} done`}
          {place && (
            <span className="ml-2 inline-flex items-center gap-0.5" data-testid="need-steps-place">
              <MapPin className="size-3" aria-hidden="true" />
              {place}
            </span>
          )}
        </p>
        <ol className="flex min-w-0 gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {own.map((need) => (
            <li
              key={need.code}
              data-testid="need-step"
              data-need={need.code}
              data-status={need.status}
              aria-current={need.status === 'active' ? 'step' : undefined}
              className={cn(
                'relative flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs',
                need.status === 'active' && 'border-brand bg-brand text-brand-foreground',
                need.status === 'done' && 'border-border bg-white text-muted-foreground',
                need.status === 'waiting' && 'border-border bg-white',
              )}
            >
              {need.status === 'done' && <Check className="size-3" aria-hidden="true" />}
              {need.label}
              <span className="sr-only">
                {need.status === 'active' ? ' (now)' : need.status === 'done' ? ' (done)' : ' (up next)'}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {active && (
        <Button
          size="sm"
          variant={next ? 'default' : 'outline'}
          className="shrink-0"
          data-testid="next-need"
          title={next ? `Done with ${active.label}. Start ${next.label}.` : `Done with ${active.label}.`}
          aria-label={next ? `Next need: ${next.label}` : 'Finish: done with every need'}
          onClick={() => act({ type: 'next_need', resource_id: '', need_code: active.code })}
        >
          {next ? (
            <>
              <span className="sm:hidden">Next</span>
              <span className="hidden sm:inline">Next:</span>
              <span className="hidden max-w-48 truncate sm:inline">{next.label}</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </>
          ) : (
            <>
              <Check className="size-4" aria-hidden="true" />
              Finish
            </>
          )}
        </Button>
      )}
    </nav>
  );
}
