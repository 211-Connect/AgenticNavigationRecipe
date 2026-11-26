'use client';

import { useState } from 'react';

import type { ShowResourcesArgs } from '@care-plan/ui-types';

import { ResourceCard } from '@/components/resource-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isAdded, needLabels, urgencyTone } from '@/lib/plan';
import { useCarePlan } from '@/lib/use-care-plan';

/** Resource cards arrive grouped by need, this many at a time, with "Show more". */
const GROUP_LIMIT = 3;

/**
 * The show_resources UI tool: one group of cards for one need. The arguments are the card
 * data; what is added or dismissed comes from the shared care plan state.
 */
export function ResourceGroup({ args }: { args: Partial<ShowResourcesArgs> }) {
  const { plan, act, running } = useCarePlan();
  const [showAll, setShowAll] = useState(false);
  const code = args.need_code;
  if (!code) return null;
  const dismissed = new Set(plan?.dismissed ?? []);
  const resources = (args.resources ?? []).filter((r) => !dismissed.has(r.id));
  const shown = showAll ? resources : resources.slice(0, GROUP_LIMIT);
  const labels = { ...needLabels(plan), [code]: args.need_label ?? code };
  return (
    <section
      aria-label={`Services for ${args.need_label}`}
      className="my-2 flex flex-col gap-2"
      data-testid="resource-group"
      data-need={code}
    >
      <header className="flex flex-col gap-1 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{args.need_label}</h3>
          <Badge className={urgencyTone(args.urgency)}>{args.urgency_label}</Badge>
          {typeof args.total === 'number' && (
            <span className="text-xs text-muted-foreground">{args.total} found</span>
          )}
        </div>
        {args.query && (
          <p className="text-xs text-muted-foreground" data-testid="group-query">
            Searched for: <span className="font-medium text-foreground">{args.query}</span>
          </p>
        )}
      </header>
      {resources.length === 0 && (
        <p className="rounded-lg border border-border bg-muted p-3 text-sm">
          No services to show here yet.
        </p>
      )}
      {shown.map((resource) => (
        <ResourceCard
          key={resource.id}
          resource={resource}
          labels={labels}
          busy={running}
          added={isAdded(plan, code, resource.id)}
          onAdd={() => act({ type: 'add', resource_id: resource.id, need_code: code })}
          onDismiss={() => act({ type: 'dismiss', resource_id: resource.id })}
        />
      ))}
      {resources.length > shown.length && (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setShowAll(true)}>
          Show {resources.length - shown.length} more
        </Button>
      )}
    </section>
  );
}
