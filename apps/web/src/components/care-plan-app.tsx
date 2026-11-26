'use client';

import { CopilotChat, CopilotKitProvider, useInterrupt, useRenderTool } from '@copilotkit/react-core/v2';
import { z } from 'zod';

import type { QuestionPayload, ShowEmergencyArgs, ShowResourcesArgs } from '@care-plan/ui-types';

import { CarePlanCard } from '@/components/care-plan-card';
import { EmergencyCard } from '@/components/emergency-box';
import { QuestionCard } from '@/components/question-card';
import { ResourceResults } from '@/components/resource-results';
import { Button } from '@/components/ui/button';
import { STARTERS } from '@/lib/starters';
import { AGENT_ID, CarePlanProvider, useCarePlan } from '@/lib/use-care-plan';
import { cn } from '@/lib/utils';

/**
 * The page side of the AG-UI contract. Three registrations cover the whole of it:
 *
 *   TOOL_CALL_*  show_resources / show_emergency  ->  useRenderTool draws the card
 *                (show_resources carries an OpenUI Lang program: see openui/library.tsx)
 *   STATE_SNAPSHOT  the care plan and V2 URLs     ->  useAgent reads it (see useCarePlan)
 *   interrupt  a question V2 asked                ->  useInterrupt shows tap-to-answer options
 *
 * The argument types come from the agent's Pydantic models (@care-plan/ui-types).
 */
function AgentUi() {
  useRenderTool(
    {
      name: 'show_resources',
      parameters: z.custom<ShowResourcesArgs>(),
      render: ({ parameters }) => <ResourceResults args={parameters ?? {}} />,
    },
    [],
  );
  useRenderTool(
    {
      name: 'show_emergency',
      parameters: z.custom<ShowEmergencyArgs>(),
      render: ({ parameters, toolCallId }) => <EmergencyCard key={toolCallId} args={parameters ?? {}} />,
    },
    [],
  );
  useInterrupt({
    agentId: AGENT_ID,
    render: ({ event, resolve }) => {
      const raw = event.value as QuestionPayload | string;
      const question: QuestionPayload = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return <QuestionCard key={question.id} question={question} onAnswer={(answer) => void resolve(answer)} />;
    },
  });
  return null;
}

function Starters() {
  const { send, ready, running, hasMessages } = useCarePlan();
  if (hasMessages) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2" data-testid="starters">
      <span className="text-xs text-muted-foreground">Try:</span>
      {STARTERS.map((starter) => (
        <Button
          key={starter.label}
          variant="outline"
          size="sm"
          disabled={running || !ready}
          title={starter.text}
          onClick={() => void send(starter.text)}
        >
          {starter.label}
        </Button>
      ))}
    </div>
  );
}

function ModeToggle() {
  const { mode, setMode, running } = useCarePlan();
  const modes = [
    { id: 'agent_led', label: 'Agent-led', hint: 'The model fills needs and urgency; only the emergency question can come back.' },
    { id: 'relay', label: 'Relay', hint: 'The model sends only a query and relays the questions V2 asks.' },
  ] as const;
  return (
    <div role="group" aria-label="Mode" className="flex rounded-lg border border-border p-0.5 text-xs">
      {modes.map((item) => (
        <button
          key={item.id}
          type="button"
          title={item.hint}
          aria-pressed={mode === item.id}
          disabled={running}
          onClick={() => setMode(item.id)}
          className={cn(
            'rounded-md px-2.5 py-1 font-medium focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none',
            mode === item.id ? 'bg-brand text-brand-foreground' : 'text-muted-foreground hover:bg-muted',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function CarePlanApp() {
  return (
    <CopilotKitProvider runtimeUrl="/api/copilotkit" agentId={AGENT_ID} showDevConsole={false} enableInspector={false}>
      <CarePlanProvider>
        <AgentUi />
        <div className="mx-auto flex h-dvh max-w-7xl flex-col">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <h1 className="text-base font-semibold">V2 care plan demo</h1>
              <p className="text-xs text-muted-foreground">
                Describe a situation in plain words. The agent fills the needs, searches V2 and builds a care plan.
              </p>
            </div>
            <ModeToggle />
          </header>
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <main className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Chat">
              <Starters />
              <div className="min-h-0 flex-1">
                <CopilotChat agentId={AGENT_ID} className="h-full" />
              </div>
            </main>
            <div className="max-h-[45dvh] overflow-y-auto border-t border-border p-4 md:max-h-none md:w-96 md:border-t-0 md:border-l">
              <CarePlanCard />
            </div>
          </div>
        </div>
      </CarePlanProvider>
    </CopilotKitProvider>
  );
}
