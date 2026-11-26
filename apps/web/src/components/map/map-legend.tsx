'use client';

import { Info } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { AREA_COLOR, AREA_FILL_OPACITY } from './map-layers';

/** As on the map: the primary halfway to white, with a primary ring (Norse's SUBTLE_DOT). */
const SUBTLE_DOT = 'bg-[color-mix(in_srgb,var(--brand)_50%,white)] ring-1 ring-brand';
const ROW = 'flex items-center gap-1.5';

function LegendSymbol({ children }: { children: ReactNode }) {
  return <span className="flex w-4 shrink-0 justify-center">{children}</span>;
}

function LegendPin() {
  return (
    <svg viewBox="0 0 27 41" className="h-4 w-[11px] shrink-0 text-yellow-500" aria-hidden="true">
      <path fill="currentColor" d="M13.5 0C6 0 0 6 0 13.5 0 23.5 13.5 41 13.5 41S27 23.5 27 13.5C27 6 21 0 13.5 0Z" />
      <circle cx="13.5" cy="13.5" r="5" fill="#fff" />
    </svg>
  );
}

/** Norse's search map legend: it explains only what the map shows. */
export function MapLegend({
  areaName,
  stepLabel,
  hasStep,
  hasPlan,
  hasUser,
  hasAlt = false,
}: {
  hasAlt?: boolean;
  areaName?: string | null;
  stepLabel?: string | null;
  hasStep: boolean;
  hasPlan: boolean;
  hasUser: boolean;
}) {
  const listId = useId();
  // On a small map the legend waits behind a button, as in Norse below lg.
  const [open, setOpen] = useState(false);
  if (!areaName && !hasStep && !hasPlan && !hasUser) return null;
  return (
    <div className="pointer-events-none absolute top-2 left-2 flex max-w-[calc(100%-4rem)] flex-col items-start gap-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
        className="pointer-events-auto flex min-h-11 items-center gap-1.5 rounded-md border border-border bg-white/95 px-2 py-1.5 text-xs shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none lg:hidden"
      >
        <Info aria-hidden className="size-3.5" />
        Map legend
      </button>
      <ul
        id={listId}
        data-testid="map-legend"
        aria-label="Map legend"
        className={cn('flex-col gap-1 rounded-md border border-border bg-white/95 px-2 py-1.5 text-xs shadow-sm', open ? 'flex' : 'hidden lg:flex')}
      >
        {areaName && (
          <li className={ROW} data-testid="map-legend-area">
            <LegendSymbol>
              <span
                className="size-3 shrink-0 rounded-[3px] border-2"
                style={{ borderColor: AREA_COLOR, backgroundColor: `color-mix(in srgb, ${AREA_COLOR} ${AREA_FILL_OPACITY * 200}%, transparent)` }}
              />
            </LegendSymbol>
            Your area: {areaName}
          </li>
        )}
        {hasStep && (
          <li className={ROW}>
            <LegendSymbol>
              <span className="size-2.5 rounded-full bg-brand ring-[1.5px] ring-white" />
            </LegendSymbol>
            {stepLabel ? `Options for ${stepLabel.toLowerCase()}` : 'Options'}
          </li>
        )}
        {hasAlt && (
          <li className={ROW}>
            <LegendSymbol>
              <span className={cn('flex size-3.5 items-center justify-center rounded-full text-[8px] font-semibold text-[color-mix(in_srgb,var(--brand)_55%,black)]', SUBTLE_DOT)}>
                1
              </span>
            </LegendSymbol>
            Other locations of a listed service
          </li>
        )}
        {hasPlan && (
          <li className={ROW}>
            <LegendSymbol>
              <span className={cn('size-2.5 rounded-full', SUBTLE_DOT)} />
            </LegendSymbol>
            In your plan
          </li>
        )}
        {hasUser && (
          <li className={ROW}>
            <LegendSymbol>
              <LegendPin />
            </LegendSymbol>
            Your location
          </li>
        )}
      </ul>
    </div>
  );
}
