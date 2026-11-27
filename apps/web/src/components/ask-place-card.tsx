'use client';

import { MapPin } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { AskPlaceArgs } from '@care-plan/ui-types';

import { Button } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';

/**
 * "Where should I look?": the ask_place card. Code draws it when the active need is met at,
 * or comes from, a place near the person and the place is not known.
 *
 * - Typed words are a new message (held while a run goes): the agent turns them into a
 *   Region with find_place, and triage reads them like any message.
 * - "Search without a place" is a card action: the agent searches with none, and never
 *   asks again.
 * - A county or a ZIP code is asked for first; a street address only if the person offers it.
 * - `optional` (in danger): offered after the hotlines and the list, which never wait for it.
 */
export function AskPlaceCard({ args }: { args: Partial<AskPlaceArgs> }) {
  const { plan, send, act, running, calls } = useCarePlan();
  const [text, setText] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [missed, setMissed] = useState(false);
  // The run the words started has ended, and there is still no place: ask again.
  const wasRunning = useRef(running);
  useEffect(() => {
    if (wasRunning.current && !running && sent && !plan?.place) {
      setSent(null);
      setMissed(true);
    }
    wasRunning.current = running;
  }, [running, sent, plan?.place]);
  if (!args.need_code || !args.stem) return null;
  // Found some places, but more than one could fit: the agent asks which. Not "not found".
  const lookups = calls.filter((c) => c.purpose === 'place_lookup');
  const lastTurn = lookups.at(-1)?.turn;
  const lookupFound = lookups.some((c) => c.turn === lastTurn && (c.total ?? 0) > 0);

  const place = plan?.place?.label;
  if (place || plan?.place_declined) {
    return (
      <p data-testid="ask-place" data-answered="true" className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <MapPin className="size-4 shrink-0" aria-hidden="true" />
        {place ? `Looking near ${place}.` : 'Searching without a place.'}
      </p>
    );
  }

  const submit = () => {
    const words = text.trim();
    if (!words || sent) return;
    setSent(words);
    void send(words);
  };

  return (
    <section
      aria-labelledby={`ask-place-${args.need_code}`}
      data-testid="ask-place"
      className="flex flex-col gap-2"
    >
      <div className="flex items-start gap-2">
        <MapPin className="mt-1 size-4 shrink-0 text-brand" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <h3 id={`ask-place-${args.need_code}`} className="text-base font-semibold">
            {args.stem}
          </h3>
          {args.optional && args.note && <p className="text-sm text-muted-foreground">{args.note}</p>}
          {missed && (
            <p className="text-sm" role="status" data-testid="ask-place-missed">
              {lookupFound ? 'Which one? Pick it below, or type a ZIP code.' : 'Not found. Try a ZIP code.'}
            </p>
          )}
        </div>
      </div>
      {sent ? (
        <p className="text-sm" role="status" data-testid="ask-place-status">
          Looking up {sent}…
        </p>
      ) : (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label className="sr-only" htmlFor={`place-${args.need_code}`}>
            Your county, ZIP code or city
          </label>
          <input
            id={`place-${args.need_code}`}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="ZIP code, city or county"
            autoComplete="postal-code"
            enterKeyHint="search"
            className="min-h-11 flex-1 rounded-lg border border-border px-3 text-base focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-9 md:text-sm"
          />
          <Button type="submit" disabled={!text.trim()}>
            Search here
          </Button>
        </form>
      )}
      {!sent && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start text-muted-foreground"
          data-testid="skip-place"
          onClick={() => act({ type: 'skip_place', resource_id: '', need_code: args.need_code })}
        >
          {args.optional ? 'Keep this list' : 'Search without a place'}
        </Button>
      )}
    </section>
  );
}
