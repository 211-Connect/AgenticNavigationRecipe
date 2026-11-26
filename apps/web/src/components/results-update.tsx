'use client';

import { ListOrdered } from 'lucide-react';
import { createContext, useContext } from 'react';

import type { ShowResourcesArgs } from '@care-plan/ui-types';

import { Button } from '@/components/ui/button';

/** Lets a note in the chat bring the results into view (on a phone, it swaps the screen). */
export const ShowResultsContext = createContext<() => void>(() => {});

/**
 * What a `show_resources` call leaves in the chat: one line saying the list changed, not
 * the cards. The cards live in the results list, which the agent edits in place, so the
 * chat never fills with the same services again.
 */
export function ResultsUpdate({ args }: { args: Partial<ShowResourcesArgs> }) {
  const showResults = useContext(ShowResultsContext);
  if (!args.need_code) return null;
  const count = args.resources?.length ?? 0;
  return (
    <p
      data-testid="results-update"
      data-need={args.need_code}
      className="my-1 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm"
    >
      <ListOrdered className="size-4 shrink-0 text-brand" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        Your list for <span className="font-medium">{args.need_label}</span>: {count} {count === 1 ? 'service' : 'services'}, best first.
      </span>
      <Button variant="outline" size="sm" onClick={showResults}>
        See the list
      </Button>
    </p>
  );
}
