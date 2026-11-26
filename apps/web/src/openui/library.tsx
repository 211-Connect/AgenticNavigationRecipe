'use client';

/**
 * The page's OpenUI component library (https://www.openui.com/docs).
 *
 * OpenUI Lang names components and passes arguments by POSITION, so the key order of each
 * `props` schema below is the contract. The agent writes programs for it in
 * apps/api/src/care_plan_api/openui.py; fixtures/openui/ holds golden programs that both
 * test suites check, so the two sides cannot drift apart unnoticed.
 *
 *   root = ResourceCarousel("N-HOU-02", "Keeping My Home", "U-3", "Ongoing", "rent help", 37, [o1])
 *   o1 = ResourceOption("id", "Name", "Organization", "Covers all 2 of your needs", ["Keeping My Home"], ...)
 *
 * `carePlanLibrary.prompt()` gives the same contract as a system prompt, for a fork that
 * wants a model to compose the UI.
 */
import './no-devtools';

import {
  createLibrary,
  defineAction,
  defineComponent,
  useTriggerAction,
  type ActionPlan,
} from '@openuidev/react-lang';
import { z } from 'zod/v4';

import { ResourceCard, type ResourceOptionData } from '@/components/resource-card';
import { ResourceCarousel as Carousel } from '@/components/resource-carousel';
import { useCarePlan } from '@/lib/care-plan-context';

const text = () => z.string().nullable().optional();

export const ResourceOption = defineComponent({
  name: 'ResourceOption',
  description:
    'One service at one location from the search results. Use it only inside a ResourceCarousel. Never invent one: every value comes from the search service.',
  props: z.object({
    id: z.string().describe('The id of the search result'),
    name: z.string(),
    organization: text(),
    fit: text().describe('Why it is suggested, in plain words: "Covers all 2 of your needs"'),
    covers: z.array(z.string()).optional().describe('Plain labels of the needs it covers'),
    distanceMiles: z.number().nullable().optional(),
    hours: text(),
    phone: text(),
    description: text(),
    website: text(),
    email: text(),
    address: text(),
    ages: text().describe('"Ages 60 and up"'),
    source: text().describe('The source 211 of the record'),
    directionsUrl: text(),
  }),
  // On its own an option is a read-only card. Inside a carousel the carousel draws it.
  component: ({ props }) => <ResourceCard resource={props as ResourceOptionData} />,
});

/** Add a search result to the care plan under a need. No model call and no search. */
export const AddToPlan = defineAction({
  name: 'add_to_plan',
  description: 'Add a search result to the care plan under a need',
  params: z.object({ resource_id: z.string(), need_code: z.string() }),
});

/** Hide a search result from this and later results. */
export const DismissResource = defineAction({
  name: 'dismiss_resource',
  description: 'Hide a search result from this and later results',
  params: z.object({ resource_id: z.string() }),
});

/**
 * A library action reaches `onAction` only as a step of an action plan, the same form the
 * parser gives `@add_to_plan(...)` written in a program.
 */
const step = (name: string, params: Record<string, string>) =>
  ({ steps: [{ type: 'custom_action', name, params }] }) as unknown as ActionPlan;

export const ResourceCarousel = defineComponent({
  name: 'ResourceCarousel',
  description:
    'Search results for one need, as a carousel. The person picks an option to see its card, then adds it to their care plan or dismisses it.',
  props: z.object({
    needCode: z.string().describe('SUNE need code, such as N-HOU-02'),
    needLabel: z.string(),
    urgency: z.string().describe('U-0 to U-4, or U-X'),
    urgencyLabel: z.string(),
    query: text().describe('The search query that found these'),
    total: z.number().nullable().optional().describe('How many the search found in all'),
    options: z.array(ResourceOption.ref),
  }),
  component: ({ props }) => {
    const { plan, running } = useCarePlan();
    const trigger = useTriggerAction();
    const dismissed = new Set(plan?.dismissed ?? []);
    // A child component arrives as a node; its props are the option's data.
    const options = (props.options ?? [])
      .map((node) => (node as unknown as { props: ResourceOptionData }).props)
      .filter((option) => option?.id && !dismissed.has(option.id));
    const need = plan?.needs?.find((n) => n.code === props.needCode);
    return (
      <Carousel
        needCode={props.needCode}
        needLabel={props.needLabel}
        urgency={props.urgency}
        urgencyLabel={props.urgencyLabel}
        query={props.query}
        total={props.total}
        options={options}
        added={(need?.resources ?? []).map((r) => r.id)}
        busy={running}
        onAdd={(option) =>
          trigger(`Add ${option.name} to my plan`, undefined, step(AddToPlan.name, {
            resource_id: option.id,
            need_code: props.needCode,
          }))
        }
        onDismiss={(option) =>
          trigger(`Dismiss ${option.name}`, undefined, step(DismissResource.name, { resource_id: option.id }))
        }
      />
    );
  },
});

export const carePlanLibrary = createLibrary({
  root: 'ResourceCarousel',
  components: [ResourceCarousel, ResourceOption],
  actions: [AddToPlan, DismissResource],
});
