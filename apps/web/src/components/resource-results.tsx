'use client';

import '@/openui/no-devtools';

import { Renderer } from '@openuidev/react-lang';

import type { ShowResourcesArgs } from '@care-plan/ui-types';

import { useCarePlan } from '@/lib/care-plan-context';
import { carePlanLibrary } from '@/openui/library';

/**
 * The show_resources UI tool. Its `ui` argument is an OpenUI Lang program; the OpenUI
 * renderer draws it with the page's component library.
 *
 * What a tap does comes back as an OpenUI action. Add and Dismiss become writes to the
 * shared care plan state, which the agent applies with no model call and no V2 call.
 */
export function ResourceResults({ args }: { args: Partial<ShowResourcesArgs> }) {
  const { act, send } = useCarePlan();
  if (!args.ui) return null;
  return (
    <Renderer
      response={args.ui}
      library={carePlanLibrary}
      onAction={(event) => {
        if (event.type === 'add_to_plan') {
          void act({ type: 'add', resource_id: event.params.resource_id, need_code: event.params.need_code });
        } else if (event.type === 'dismiss_resource') {
          void act({ type: 'dismiss', resource_id: event.params.resource_id });
        } else if (event.type === 'open_url') {
          window.open(String((event.params as { url?: string }).url ?? ''), '_blank', 'noopener');
        } else if (event.type === 'continue_conversation') {
          void send(event.humanFriendlyMessage);
        }
      }}
    />
  );
}
