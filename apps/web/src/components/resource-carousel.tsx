'use client';

import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { ResourceCard, type ResourceOptionData } from '@/components/resource-card';
import { Badge } from '@/components/ui/badge';
import { urgencyTone } from '@/lib/plan';
import { cn } from '@/lib/utils';

type Props = {
  needCode: string;
  needLabel: string;
  urgency: string;
  urgencyLabel: string;
  /** The search query written for this group, shown so a bad one is easy to spot. */
  query?: string | null;
  total?: number | null;
  options: ResourceOptionData[];
  /** Ids already in the plan under this need. */
  added?: string[];
  busy?: boolean;
  onAdd?: (option: ResourceOptionData) => void;
  onDismiss?: (option: ResourceOptionData) => void;
};

/**
 * Search results for one need, as a carousel of options. Picking an option shows its card
 * below, with the actions. The carousel is one radio group: Tab reaches it once, and the
 * arrow keys move between options, as for any set where exactly one is picked.
 */
export function ResourceCarousel({
  needCode,
  needLabel,
  urgency,
  urgencyLabel,
  query,
  total,
  options,
  added = [],
  busy,
  onAdd,
  onDismiss,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(options[0]?.id ?? null);
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const track = useRef<HTMLDivElement>(null);
  // True while the carousel scrolls because an option was picked, so that scroll is not
  // read as a swipe.
  const scrollingToPick = useRef(false);
  // The picked option can go away (dismissed): fall back to the first one left.
  const selected = options.find((o) => o.id === selectedId) ?? options[0];
  const index = selected ? options.indexOf(selected) : -1;
  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
  }, [selected, selectedId]);

  const pick = (position: number, focus = false) => {
    const option = options[Math.max(0, Math.min(options.length - 1, position))];
    if (!option) return;
    setSelectedId(option.id);
    const tile = tiles.current.get(option.id);
    scrollingToPick.current = true;
    setTimeout(() => (scrollingToPick.current = false), 600);
    tile?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    if (focus) tile?.focus();
  };

  // On a touch screen a swipe is the pick: when the carousel comes to rest, the option at
  // its leading edge is selected and its card shows. With a mouse, a click picks.
  const pickLeading = useCallback(() => {
    const el = track.current;
    if (!el || scrollingToPick.current) return;
    const edge = el.getBoundingClientRect().left;
    let best: string | null = null;
    let distance = Infinity;
    for (const [id, tile] of tiles.current) {
      const d = Math.abs(tile.getBoundingClientRect().left - edge);
      if (d < distance) [best, distance] = [id, d];
    }
    if (best) setSelectedId(best);
  }, []);
  useEffect(() => {
    const el = track.current;
    if (!el || typeof window.matchMedia !== 'function' || !window.matchMedia('(pointer: coarse)').matches) return;
    let timer: ReturnType<typeof setTimeout>;
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(pickLeading, 140);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener('scroll', onScroll);
    };
  }, [pickLeading]);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      pick(index + step, true);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      pick(event.key === 'Home' ? 0 : options.length - 1, true);
    }
  };

  const groupId = `options-${needCode}`;
  return (
    <section
      aria-label={`Services for ${needLabel}`}
      className="my-2 flex flex-col gap-2"
      data-testid="resource-group"
      data-need={needCode}
    >
      <header className="flex flex-col gap-1 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={groupId} className="text-sm font-semibold">
            {needLabel}
          </h3>
          <Badge className={urgencyTone(urgency)}>{urgencyLabel}</Badge>
          {typeof total === 'number' && <span className="text-xs text-muted-foreground">{total} found</span>}
        </div>
        {query && (
          <p className="text-xs text-muted-foreground" data-testid="group-query">
            Searched for: <span className="font-medium text-foreground">{query}</span>
          </p>
        )}
      </header>

      {options.length === 0 ? (
        <p className="rounded-lg border border-border bg-muted p-3 text-sm">No services to show here yet.</p>
      ) : (
        <>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous option"
              disabled={index <= 0}
              onClick={() => pick(index - 1)}
              className="hidden shrink-0 rounded-full border border-border bg-white p-1.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-40 sm:block"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            {/* A phone has no arrows: the next option peeks in from the right, and a swipe picks. */}
            <div
              ref={track}
              role="radiogroup"
              aria-labelledby={groupId}
              onKeyDown={onKeyDown}
              data-testid="resource-carousel"
              className="-mx-4 flex min-w-0 flex-1 snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain px-4 py-1 [scrollbar-width:none] motion-safe:scroll-smooth sm:mx-0 sm:px-0.5 [&::-webkit-scrollbar]:hidden sm:[scrollbar-width:auto]"
            >
              {options.map((option, i) => {
                const on = option.id === selected?.id;
                const inPlan = added.includes(option.id);
                return (
                  <button
                    key={option.id}
                    ref={(node) => {
                      if (node) tiles.current.set(option.id, node);
                      else tiles.current.delete(option.id);
                    }}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    tabIndex={on ? 0 : -1}
                    onClick={() => pick(i)}
                    data-testid="resource-option"
                    data-resource-id={option.id}
                    className={cn(
                      'flex min-h-28 w-[78%] shrink-0 snap-start scroll-ml-4 flex-col gap-1 rounded-lg border bg-white p-3 text-left focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none sm:w-56 sm:scroll-ml-0',
                      on ? 'border-brand ring-1 ring-brand' : 'border-border hover:bg-muted',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        Option {i + 1} of {options.length}
                      </span>
                      {inPlan && (
                        <span className="flex items-center gap-1 font-medium text-brand">
                          <Check className="size-3" aria-hidden="true" />
                          In your plan
                        </span>
                      )}
                    </span>
                    <span className="line-clamp-2 text-sm leading-snug font-semibold">{option.name}</span>
                    {option.organization && (
                      <span className="line-clamp-1 text-xs text-muted-foreground">{option.organization}</span>
                    )}
                    {option.fit && <span className="text-xs font-medium text-brand">{option.fit}</span>}
                    {option.distanceMiles != null && (
                      <span className="text-xs text-muted-foreground">{option.distanceMiles} miles away</span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label="Next option"
              disabled={index >= options.length - 1}
              onClick={() => pick(index + 1)}
              className="hidden shrink-0 rounded-full border border-border bg-white p-1.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-40 sm:block"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>
          {selected && (
            <div aria-live="polite">
              <ResourceCard
                key={selected.id}
                resource={selected}
                busy={busy}
                added={added.includes(selected.id)}
                onAdd={onAdd && (() => onAdd(selected))}
                onDismiss={onDismiss && (() => onDismiss(selected))}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
