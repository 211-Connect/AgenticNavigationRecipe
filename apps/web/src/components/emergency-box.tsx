'use client';

import { Phone } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { Hotline, SafetyOption, ShowEmergencyArgs } from '@care-plan/ui-types';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useCarePlan } from '@/lib/care-plan-context';
import { telHref } from '@/lib/details';
import { cn } from '@/lib/utils';

/**
 * The numbers a person can call. They come only from V2's emergency question; the page adds
 * no numbers of its own, so with none sent nothing is drawn. One tap calls (a tel: link).
 * Layout and classes follow Norse's emergency-box.tsx.
 */
export function HotlineNumbers({ hotlines = [], soft = false }: { hotlines?: Hotline[]; soft?: boolean }) {
  if (hotlines.length === 0) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="hotlines">
      <p className={cn('font-semibold', soft ? 'text-base' : 'text-lg')}>You can talk to someone right now.</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {hotlines.map((line, i) => (
          <a
            key={line.number}
            href={telHref(line.number)}
            aria-label={`Call ${line.number}, ${line.label}`}
            className={cn(
              'flex min-h-12 items-center justify-center gap-2 rounded-lg px-4 text-base font-semibold no-underline sm:min-h-11 sm:justify-start',
              i === 0
                ? soft
                  ? 'bg-orange-700 text-white'
                  : 'bg-red-700 text-white'
                : soft
                  ? 'border border-orange-700 bg-white text-orange-900'
                  : 'border border-red-700 bg-white text-red-700',
            )}
          >
            {i === 0 && <Phone className="size-4" aria-hidden="true" />}
            Call {line.number}
            <span className="sr-only">, {line.label}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

type BoxProps = {
  stem: string;
  hotlines?: Hotline[];
  /** The calmer orange card: placement before_results, not the popup. */
  soft?: boolean;
  options?: SafetyOption[];
  busy?: boolean;
  onAnswer?: (value: string) => void;
  onSkip?: () => void;
  skipLabel?: string;
  headingId?: string;
};

/** The emergency card: V2's question, V2's hotlines and V2's answers, exactly as sent. */
export function EmergencyBox({
  stem,
  hotlines,
  soft = false,
  options = [],
  busy = false,
  onAnswer,
  onSkip,
  skipLabel = 'Skip to results',
  headingId = 'emergency-question',
}: BoxProps) {
  return (
    <section
      aria-label="Emergency help"
      role={soft ? 'status' : 'alert'}
      data-testid="emergency"
      data-soft={soft}
      className={cn(
        'flex flex-col gap-2 rounded-lg border p-3 md:gap-3 md:p-4',
        soft ? 'border-orange-400 bg-orange-50' : 'border-red-700 bg-red-50',
      )}
    >
      <h2
        id={headingId}
        className={cn('text-base font-semibold md:text-xl', soft ? 'text-orange-900' : 'text-red-700')}
      >
        {stem}
      </h2>
      <HotlineNumbers hotlines={hotlines} soft={soft} />
      {(options.length > 0 || onSkip) && (
        <div role="group" aria-labelledby={headingId} className="grid grid-cols-1 gap-2 md:flex md:flex-wrap">
          {options.map((option) => (
            <Button
              key={option.value}
              variant="outline"
              disabled={busy}
              className={cn(
                'h-auto min-h-11 justify-start rounded-lg bg-white px-3 py-2 text-left text-sm whitespace-normal',
                soft ? 'border-orange-400 text-orange-900' : 'border-red-700 text-red-700',
              )}
              onClick={() => onAnswer?.(option.value)}
            >
              {option.label}
            </Button>
          ))}
          {onSkip && (
            <Button
              variant="link"
              disabled={busy}
              data-testid="emergency-skip"
              className={cn('h-auto min-h-11 justify-self-start px-1', soft ? 'text-orange-900' : 'text-red-700')}
              onClick={onSkip}
            >
              {skipLabel}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The show_emergency UI tool: hotlines with nothing to answer (the person said they are in
 * danger, or the agent heard it). `popup` opens over the chat once; the card stays in the
 * chat after it is closed, so closing never takes the numbers away. When it `replaces` an
 * emergency question drawn earlier, that question closes: the numbers answer it.
 */
export function EmergencyCard({ args }: { args: Partial<ShowEmergencyArgs> }) {
  const popup = args.placement === 'popup';
  const [open, setOpen] = useState(popup);
  const { hold } = useCarePlan();
  useEffect(() => {
    if (args.replaces) hold.closeQuestion(args.replaces);
  }, [hold, args.replaces]);
  if (!args.stem) return null;
  return (
    <>
      <EmergencyBox stem={args.stem} hotlines={args.hotlines} soft={!popup} headingId="emergency-card" />
      {popup && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent hideClose aria-describedby="emergency-popup-note" data-testid="emergency-popup">
            <DialogTitle className="sr-only">Emergency help</DialogTitle>
            <EmergencyBox
              stem={args.stem}
              hotlines={args.hotlines}
              headingId="emergency-popup-heading"
              onSkip={() => setOpen(false)}
              skipLabel="Continue to results"
            />
            <DialogDescription id="emergency-popup-note" className="text-sm text-muted-foreground">
              These numbers come from the search service for your area.
            </DialogDescription>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
