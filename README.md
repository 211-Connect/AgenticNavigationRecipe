# V2 care plan demo

A person describes a situation in plain words. An agent fills the SUNE dimensions from the
conversation, calls the Connect211 V2 Search API, and builds a care plan: the needs, how
urgent each one is, and the services the person picks from cards.

The repo is built to be forked. Three layers meet only over [AG-UI](https://docs.ag-ui.com),
so you can replace any one of them and keep the other two.

```
browser            web server                agent server              outside
+-------------+    +-------------------+     +--------------------+    +------------+
| CopilotKit  | -> | Next.js           | --> | FastAPI + LangGraph| -> | V2 Search  |
| React hooks |    | /api/copilotkit   |     | POST /agent        |    | OpenRouter |
+-------------+    +-------------------+     +--------------------+    +------------+
   apps/web            apps/web                  apps/api
                 AG-UI events                AG-UI events
```

Keys live only in the agent server. The browser talks only to `/api/copilotkit`, so there is
no CORS setup and no key in the browser.

## Quick start

You need Docker, a tenant id and a V2 API key from Connect211, and your own
[OpenRouter](https://openrouter.ai) key.

```sh
git clone <this repo> && cd v2-care-plan-demo
cp .env.example .env
# fill three values in .env: V2_TENANT_ID, V2_API_KEY, OPENROUTER_API_KEY
docker compose up
```

Open <http://localhost:3000>.

No keys yet? Set `DEMO_OFFLINE=1` in `.env`. The agent then uses a scripted model and
recorded V2 answers, and the six example buttons above the chat all work.

## What to try

| Button | What it shows |
| --- | --- |
| The veteran | Several needs in one V2 call. Services that cover every need come first. |
| Home from hospital | Urgency is held per need. Needs that share a level go in one call. |
| Shutoff notice | Same-day urgency. The emergency check runs and its question is relayed. |
| WIC office | A named program. The need reorders results and never filters them. |
| Not safe at home | The emergency question comes first, as a popup with tap-to-call hotlines. |
| Not sure | The model is not confident, so only a query goes and V2 asks the question. |

Beside each value in the care plan the page shows V2's echo: `caller` or `inferred`, and
`use` or `ask`. "V2 calls" lists the URL of every call. A URL holds no key, so you can rerun
one with your own `x-api-key` header.

## The repository

| Path | Contents |
| --- | --- |
| `packages/v2_client/` | **Copy this.** URL builder, the call, and response models for both question shapes. Under 600 lines, `httpx` and `pydantic` only. |
| `packages/sune/` | **Copy this.** The pinned SUNE v1 needs (16 top-level, 74 specific), the needs tool schema, the care plan model, the query-word rules. |
| `apps/api/` | The agent server: the LangGraph graph, prompts, UI tools, the AG-UI endpoint, a command-line runner. |
| `apps/web/` | The Next.js app: the CopilotKit runtime route, the chat page, the cards, and the OpenUI component library. |
| `packages/ui-types/` | TypeScript types for everything inside the AG-UI events. Generated from the agent's Pydantic models. |
| `fixtures/` | V2 answers for offline runs, and the scripted scenarios. |
| `tests/` | Offline tests, and a live contract check (`tests/live_smoke.py`). |

A reader on another stack copies `v2_client` and `sune` and replaces the rest.

## How a turn works

One graph, five steps (`apps/api/src/care_plan_api/graph.py`):

1. **Read.** The model fills the care plan through one tool call: needs (only when it is
   confident), urgency per need, stance, characteristics, barriers, and case notes for what no
   code holds. It also writes one short search query per urgency level.
2. **Search.** One V2 call per urgency level, in parallel, with `clarify=never`. One more call
   sends the person's own words with `limit=1`. It is read only for the emergency question.
3. **Ask.** A question from V2 becomes an interrupt. A tapped option is written into the next
   URL as it is, with no model call. Typed text goes back to Read.
4. **Present.** Cards are UI tool calls (`show_resources`, `show_emergency`). Then one or two
   sentences of reply.
5. **Actions.** Add, Dismiss and Remove write to shared state and are applied by a reducer
   node: no model call, no V2 call.

V2 picks the questions. The agent relays them and writes the answers back into the URL.

### Two modes

The toggle in the header sets the mode for the next message.

- **Agent-led** (default): the model fills `needs` and `urgency` and sends `clarify=never`,
  so only the emergency question can come back.
- **Relay**: the model sends only `query` and relays the questions V2 asks.

When the model is not confident about any need, agent-led mode falls back to relay for that
message: only a query goes, and V2's own question asks.

## The AG-UI contract

| Feature | AG-UI event | Agent side | Page side |
| --- | --- | --- | --- |
| Short reply | `TEXT_MESSAGE_*` | the reply step | the default chat message |
| Resource and emergency cards | `TOOL_CALL_*` | a UI tool call whose arguments are the card data | `useRenderTool` |
| Search results as a carousel | inside `show_resources`: its `ui` argument | an OpenUI Lang program, written by code | the OpenUI `Renderer` and the page's component library |
| Care plan, intent echo, V2 URLs | `STATE_SNAPSHOT` | the graph's shared state | `useAgent` |
| Questions | `CUSTOM on_interrupt`, then a resumed run | `interrupt()` | `useInterrupt` |
| Add, dismiss, remove | a state write, then a run | the `apply_actions` node | `agent.setState` |
| Start, end, errors | `RUN_STARTED`, `RUN_FINISHED`, `RUN_ERROR` | `ag-ui-langgraph` | loading and error states |

AG-UI fixes the envelope. The agent's Pydantic models fix what goes inside
(`apps/api/src/care_plan_api/contract.py`), and `packages/ui-types` is generated from them.
After changing a model, run `make types`. A test fails while the generated files are stale.

What a fork changes:

- **Another agent framework** only has to emit these events on `POST /agent`.
- **Another web server** only has to forward them (`apps/web/src/app/api/copilotkit`). This is
  where sign-in and rate limits go.
- **Another client** only has to read them and know the two UI tool names.

## Search results: an OpenUI carousel

Search results are shown as a carousel of options, one carousel per need. The person picks an
option to see its card, then adds it to the plan, dismisses it, calls, or gets directions.
Each option says why it is there, from V2's `matched_needs`: "Covers all 2 of your needs".

The carousel is described in [OpenUI Lang](https://www.openui.com/docs), an open standard
for generative UI. A program names components and passes arguments by position:

```
root = ResourceCarousel("N-HOU-02", "Keeping My Home", "U-3", "Ongoing", "rent assistance", 37, [o1, o2])
o1 = ResourceOption("id-1", "Emergency Rent Assistance", "Community Action", "Covers all 2 of your needs", ...)
```

- **The agent writes the program with plain code, not with the model**
  (`apps/api/src/care_plan_api/openui.py`). Every name, phone number and address on a card is
  what V2 sent. Text from V2 is escaped, so it can never become a statement of its own.
- **The page defines the components** (`apps/web/src/openui/library.tsx`) and draws the
  program with the OpenUI `Renderer`. The carousel itself is a plain React component
  (`apps/web/src/components/resource-carousel.tsx`): one radio group, arrow keys to move.
- **Taps come back as OpenUI actions**, `add_to_plan` and `dismiss_resource`, and become
  writes to the shared care plan state.
- **Argument order is the contract.** `fixtures/openui/` holds golden programs. The Python
  suite checks the agent still writes them, and the web suite parses them with the real
  library. Change the order on one side only and a test goes red.

The program travels as the `ui` argument of the `show_resources` tool call, beside the same
options as data (`resources`), so a client that does not speak OpenUI can still draw cards.

Only `@openuidev/react-lang` is used: the language, the parser and the renderer. OpenUI's
own component kit is not installed. To let a model compose the UI instead,
`carePlanLibrary.prompt()` returns the same contract as a system prompt.

## Phone first

The page is laid out for a phone first and widens from there.

- **Phone:** the chat has the whole screen. The care plan is a sheet that rises from the
  bottom, opened from a button in the header that keeps a count of the services added. A
  carousel shows one option with the next peeking in, and a swipe picks. A card's main
  action spans the card. Details and the emergency question open as full-width sheets.
- **From 768px:** the care plan sits beside the chat, the carousel gets arrows, and controls
  tighten for a pointer.
- Every control is a 44px target on a phone, nothing scrolls sideways down to 320px, inputs
  are 16px so iOS does not zoom, and the layout keeps clear of the notch and home bar.

`make test-e2e` runs a phone project (390 wide, touch) that checks these.

## Safety and privacy

- V2 owns the emergency question. The agent relays it first and never suppresses it. Hotlines
  are drawn exactly as V2 sent them; the page adds no numbers of its own.
- No safety logic lives in the prompt, so behaviour is the same on every model. The one
  exception: when the model hears immediate danger it sends `urgency=U-0`.
- Search queries name the help, not the person. Characteristic and barrier codes add words
  from a fixed table (`packages/sune/src/sune/query_words.py`). Sensitive codes add none.
- **No case note ever reaches a search query.** A query that repeats a case note is replaced
  by the need names, and a test checks every scripted conversation.
- The emergency check does send the person's own words to V2, once per message. V2 logs
  queries, as v1 does today.
- Immigration status and identity are recorded only when the person states them. They are
  never asked for and never inferred.
- Conversation text reaches OpenRouter and the model provider it routes to. The agent asks
  OpenRouter for providers that do not collect data.
- Nothing is stored. Conversations live in memory and end with the process.
- Results are referrals, not eligibility decisions.

## Working on it

```sh
make install       # uv sync, pnpm install
make dev           # agent server on :8000 and the page on :3000, no Docker (needs .env)
make dev-offline   # the same, scripted model and recorded answers, no keys
make test          # both test suites and the generated-types check, no keys
make test-e2e      # one browser test per scenario (Playwright), no keys
make types         # regenerate packages/ui-types after changing a Pydantic model
make smoke         # live contract check against V2 (needs V2_TENANT_ID and V2_API_KEY)
```

The agent also runs from a terminal:

```sh
uv run care-plan --offline --list
uv run care-plan --offline --scenario unsafe
uv run care-plan                      # OpenRouter and live V2, needs .env
```

### Settings

| Variable | Meaning |
| --- | --- |
| `V2_BASE_URL` | The gateway base. Default `https://dev-services.c211.io/norse-api`. |
| `V2_TENANT_ID`, `V2_API_KEY` | Issued by Connect211. The key's scopes decide which tenants it may read. |
| `V2_LOCALE` | Exactly one supported language code, such as `en` or `es`. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Your key, and any model with reliable tool calling. |
| `DEMO_OFFLINE` | `1` for the scripted model and recorded V2 answers. |
| `DEFAULT_MODE` | `agent_led` or `relay`. |
| `AGENT_URL` | Web server only: where the agent server is. Compose sets it. |

## What V2 does that this relies on

- `tenant_id` and `locale` are required in the URL. The key goes in the `x-api-key` header.
- `needs` takes several codes and never filters. `N-X` and unknown codes are a 400.
- `urgency` takes one code per call, `U-0` to `U-4`, or `U-X` for unknown.
- `taxonomy` is the only hard filter. The agent never uses it.
- `clarify=never` drops every question except the emergency question.
- `weak_match: true` with no needs means "ask", never "no help exists".
- A question's option names the URL parameter it writes. Applying an answer means appending
  that value to that parameter.
- Two question shapes exist. The client reads both: `placement` when present, else derived
  from the legacy `importance`.

The request and response shapes are a draft until the V2 ADR is accepted.

## Known limits

- **The fixtures are synthetic.** They were built by hand from Norse-API's OpenAPI document,
  not recorded. `make smoke` checks the same requests live; `--record DIR` saves real answers.
- The needs list is pinned from SUNE v1 because V2 has no needs endpoint yet. Re-pin with
  `make pin-sune` when the vocabulary changes.
- Place is a ZIP code only. Turning a spoken place into coordinates needs v1 geocoding, which
  is not wired.
- Stance, characteristics and barriers are extracted and shown as "coming soon". V2 does not
  read them yet.
- No map, no stored conversations, English interface only.
