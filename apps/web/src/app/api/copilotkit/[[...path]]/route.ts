/**
 * The web server's one job: forward AG-UI between the browser and the agent server.
 *
 * The browser talks only to this route, so there is no CORS setup and no key in the
 * browser. This is the place a fork adds sign-in, rate limits or a second agent.
 */
import { HttpAgent } from '@ag-ui/client';
import { CopilotRuntime, createCopilotRuntimeHandler } from '@copilotkit/runtime/v2';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

let handler: ((request: Request) => Promise<Response>) | undefined;

function getHandler() {
  if (!handler) {
    const url = process.env.AGENT_URL ?? 'http://localhost:8000/agent';
    handler = createCopilotRuntimeHandler({
      runtime: new CopilotRuntime({ agents: { care_plan: new HttpAgent({ url }) } }),
      basePath: '/api/copilotkit',
    });
  }
  return handler;
}

const route = (request: Request) => getHandler()(request);

export { route as GET, route as POST, route as PATCH, route as DELETE };
