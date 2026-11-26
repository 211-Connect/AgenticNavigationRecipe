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
| Shutoff notice | Same-day urgency. Triage's soft emergency question is a card, not a popup; a tap on it refines the plan. |
| WIC office | A named program. The need reorders results and never filters them. |
| Not safe at home | The emergency question comes first, as a popup with tap-to-call hotlines, while the model is still working. "Yes" sends U-0. |
| Not sure | The model is not confident, so it asks in its own words. A tap made while it works is held, then refines the plan. |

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

One graph, one path (`apps/api/src/care_plan_api/graph.py`):

```
START ─► route
          ├─ card tap, skipped safety question ───────────────────────► END   (no model)
          ├─ held taps ─────────────────────────► agent ⇄ tools ──────► END   (no ack, no triage)
          └─ new message ─► fan_out ─► ack ───────────────────────────► END
                                    ─► triage ────────────────────────► END
                                    ─► agent ⇄ tools ─► (finish) ─────► END
```

1. **Route.** Applies card actions and the taps held on the page, then picks a branch.
2. **Fan out.** A new message starts three branches together:
   - **Ack.** The same model, with a small fixed prompt and a 60-token cap, streams one or
     two short sentences: the message was heard, and what happens next.
   - **Triage.** V2's emergency check: the person's own words, no urgency, `clarify=never`,
     `limit=1`. Its question is drawn the moment V2 answers (`ask_emergency`), ahead of
     the model and every card.
   - **Agent.** The tool loop below.
3. **Agent ⇄ tools.** Each step, the model calls tools, and code runs them:

   | Tool | What the model sends | What code does |
   | --- | --- | --- |
   | `update_case` | Needs, urgency per need, characteristics, barriers, case notes, place. | Checks every code against SUNE and writes the care plan. |
   | `search_v2` | Needs, one urgency, a query. | Builds the URL (`clarify=never`, `U-0` once the person is in danger, the case-note check), calls V2, files the hits, returns a short list. |
   | `ask_followups` | 1 to 3 questions, as an OpenUI Lang program. | Parses it against the question library, drops it if anything is outside it or the rules, writes it again, and draws it without blocking. |
   | `present_plan` | Service ids, best first, and one or two sentences. | Draws only services a V2 answer sent, and the sentences (never a phone number). Ends the turn. |

   Limits per turn: 4 searches, 3 follow-up questions, 6 model steps. A limit reached
   means code presents what was found (`finish`).
4. **Taps are held.** An answer to a follow-up or to the emergency question, and a card
   action, wait on the page while a run goes (`apps/web/src/lib/hold.ts`), then go as the
   next run's input: `actions` and `taps` in shared state. A follow-up group goes when
   every question in it has an answer, or on "Send my answers". Words typed in the
   own-words box are a new message, so triage runs on them.
5. **Emergency answers are code.** "Yes, I am in danger" sets `danger`: every later search
   sends `urgency=U-0`, and V2's hotline card closes the question (its `replaces` field).
   "No, I am safe…" sets the urgency of needs that had none. A skip costs no model call.

There are no interrupts: every question is a card that stays on the page, and its answer
is the next run's input.

### One mode

There is one path: the model fills `needs` and `urgency` and sends `clarify=never`, so only
V2's emergency question can come back. When the model is not confident about any need, it
asks its own follow-up questions; it can also search by words only.

## Planned: the next flow

**Status: agreed on 2026-11-26.** Steps 1 (ack and triage, one mode) and 2 (the agent loop,
`ask_followups`, held taps) are built, and "How a turn works" above describes them. Steps 3
to 5 are not built yet.

### What was decided

- **One path: agent-led.** The mode toggle, `mode` in shared state and `DEFAULT_MODE` go.
  When the model is not confident about any need, it still sends only a query and relays
  V2's question, as agent-led does today.
- **The person hears back at once.** A short reply streams before any search runs.
- **The emergency check runs first.** It starts the moment a message arrives, beside the
  model, so a danger popup never waits for the model.
- **The model asks follow-ups in its own words,** as tap-to-answer buttons in OpenUI. A
  typed answer always works too.
- **The model decides when to search,** at any step, as a tool call.
- **Case notes and services line up.** Every case note is met by a service that addresses
  it, or is shown as still open.
- **Services come in bundles:** services near each other that together cover the person's
  needs.
- **Taps made during a run are held** until the run ends, then sent as the next run's input.
- **Place comes from the Regions API** with the same V2 key. See "Place" below.

### The graph

```
START ─► route
          ├─ card tap ───────► apply_actions ──────────────────────────► END   (no model)
          ├─ held taps ──────► agent                                          (no triage: no new words)
          └─ new message ───► fan_out
                                ├─ ack      same model, small prompt, streamed
                                ├─ triage   V2: the person's own words, no urgency, limit=1
                                └─ agent ◄────────────────┐
                                     │  same model, tools: │
                                     │   update_case       │
                                     │   ask_followups     │
                                     │   find_place        │
                                     │   search_v2         │
                                     │   present_plan      │
                                     ▼                     │
                                   tools ──────────────────┘  until present_plan or a limit
                                                                                     │
                                                                                     ▼
                                                                                    END

triage says popup ─► the emergency popup shows at once, ahead of everything else
typed answer      ─► a new message: triage runs on it
```

| Node | What it does | Model call |
| --- | --- | --- |
| `route` | Picks the branch from what arrived: a card tap, held taps, or a new message. | no |
| `fan_out` | Starts `ack`, `triage` and `agent` together. | — |
| `ack` | One or two short sentences that say the message was heard and what happens next: "That sounds hard. I'm looking for rent help near you now." | yes, streamed |
| `triage` | The V2 emergency check (below). A popup or a soft card shows the moment it returns. | no |
| `agent` | A tool loop. It fills the case, asks, searches and presents. | yes |
| `apply_actions` | Add, Dismiss, Remove from a card, as today. | no |

### The agent's tools

| Tool | What the model sends | What code does |
| --- | --- | --- |
| `update_case` | Needs, urgency per need, characteristics, barriers, case notes, a short summary. | Checks every code against SUNE, gives each case note an id (`cn-1`), writes the care plan to shared state. |
| `ask_followups` | 1 to 3 questions, as an OpenUI Lang program. | Parses it against the question library, drops it if anything is outside the library, and draws it without blocking. |
| `find_place` | The words the person used for a place: "King County", "98101". | Calls the Regions typeahead and returns up to 5 Regions. A pick goes to `update_case`. |
| `search_v2` | Needs, one urgency, a query, a region. | Builds the URL, calls V2, keeps the hits with coords and `matched_needs`, and gives the model a short list back. |
| `present_plan` | Bundles of service ids, each id with what it addresses and one plain reason. | Checks every id came from a V2 answer, works out distances, writes the bundle OpenUI from V2's data, and draws it. |

Limits per turn: 4 V2 searches, 3 follow-up questions (not counting the emergency
question), 6 model steps. A limit reached means the agent presents what it has.

### The emergency check

V2's emergency detection runs on every search: one ml-broker call scores needs, urgency and
emergency from the `query` text. The rules engine shows the emergency question only when
both hold (Norse-API `src/v2/rules/questions.ts`):

1. the emergency band from the `query` text is popup or soft, and
2. no `urgency` is in the URL. A caller `U-1` to `U-4` reads as "the person said they are
   safe" and hides the question.

The agent's own searches break both: the query is the model's 2 to 6 words, and the urgency
is the model's guess. So `triage` is a call of its own, with the person's own words, no
urgency, `clarify=never` and `limit=1`. It runs on every new typed message, from the
start of the turn. Its answer is read only for the emergency question.

- The emergency question and its hotlines come only from V2. The model never writes a
  hotline, a safety instruction or a crisis question.
- "Yes, I'm in danger" sets `danger`, and every later search sends `urgency=U-0`, as today.
- For the V2 ADR (ISS-2493): V2 cannot tell an urgency the person confirmed from one an
  agent guessed. A marker for "guessed", or a rule that only a confirmed urgency hides the
  emergency question, would let one call do both jobs.

### Follow-up questions

- The model writes them as OpenUI Lang against a small library: `FollowUps`,
  `Question(stem, options, multi)`, `Choice(label, value)`, `OwnWords()`.
- Every question has an "In your own words" box. Typed text is a new message: triage runs
  on it.
- Plain words, short sentences, 2 to 5 choices. Questions never ask for immigration status
  or identity.
- They show while the search runs. Taps are held on the page and sent when the run ends,
  as one input to the next run, which refines the plan.
- Service cards stay written by code: every name, phone number and address is what V2 sent.

### Case notes and services

1. Each case note gets an id and is filed under one or more needs. A SUNE barrier or
   characteristic code is added when one fits: "no car, bus only" is `E-BAR-ACCESS`.
2. The model turns a note into search words that name the help, never the note itself:
   "kids are 2 and 5" becomes "child care"; "works nights" becomes "evening hours". Code
   still checks that no query repeats a case note.
3. In `present_plan` each service says what it addresses:
   `addresses: ["cn-1", "need:N-HOU-02"]`, with one plain reason.
4. Code checks every id in `addresses` is real, and that every case note is either
   addressed or marked "still looking". A note still open becomes the next question or
   search.
5. The plan shows "What you told us → what helps": one line per note, with its service or
   "still looking".

Whether a service really fits a note ("open evenings") is the model reading V2's
description text. Code checks the ids, not the reading.

### Bundles

1. Code builds candidate bundles from every hit so far: sets of services that together
   cover all needs and case notes, ranked by notes covered, then needs covered, then how
   close together they are and how close to the person. A service that covers several
   needs counts once.
2. The model picks 2 or 3 and writes one plain sentence each: "These two are on the same
   street. One helps with rent, one with food."
3. Code draws them from V2's data.

"Near you" needs a place. Without one, "near each other" still works from the services'
own coords.

### Place

The Regions typeahead takes the V2 key through the gateway (Norse-API #380, on dev from
2026-11-26):

```
GET {V2_BASE_URL}/v1/internal/regions?q=king&types=county&states=WA
x-api-key: <your V2 key>
```

It answers `{ items: [{ id, type, name, state, centroid }] }`, and the `id` goes into
`region=` on search. The agent server makes the call; the browser never sees the key. A
5-digit ZIP needs no lookup: it is `zip:98101`.

- ZIP centroids on dev are not reliable: on 2026-11-26 every `981xx` ZIP had the same
  point, the middle of King County. Distance is measured from the person's coordinates or
  the Region's outline, not from a ZIP centroid.
- The route is under `/internal/`. If the gateway ever blocks `/internal/*` (ISS-1887),
  it has to leave `/internal/regions` open.

### Speed

The ack is short, so the time to its first word is what the person feels. From OpenRouter's
latency guide:

- Every call in a conversation sends the same `session_id` (the thread id), so OpenRouter
  keeps it on the provider holding the warm prompt cache.
- The fixed part of each prompt comes first and does not change: instructions and the SUNE
  catalogue, then the conversation.
- `provider: {preferred_max_latency: {p90: 2.5}}` sits beside `data_collection: "deny"`.
  It is a preference, so a busy hour never fails a call.
- The model name is the same on every call: no `:nitro`, no fixed `provider.order`. Either
  breaks the provider pinning.
- `data_collection: "deny"` leaves fewer providers and can cost some speed. It stays.
- Checked on 2026-11-26 against OpenRouter's prompt-caching page: Anthropic models are
  **not** cached automatically. A request must carry `cache_control`, either one top-level
  `cache_control` field (OpenRouter then marks the last cacheable block) or markers on up to
  four content blocks. The default lifetime is 5 minutes (`"ttl": "1h"` extends it), and
  prompts under the model's minimum (512 tokens on Sonnet 5.5) are never cached. Every call
  sends the top-level `cache_control: {type: "ephemeral"}`; a provider that caches on its
  own ignores it (checked live on DeepSeek). `session_id` and `preferred_max_latency` are
  sent too.

### What changes from today's guarantees

| Today | Next |
| --- | --- |
| V2 picks the questions. | The model asks. V2 asks only the emergency question, and it comes first. |
| OpenUI is written by code, never by the model. | Still true for service cards. Questions are written by the model, inside a small library. |
| No case note ever reaches a search query. | Still true. Notes shape the search through the words the model picks and the codes it records. |
| Behaviour is the same on every model. | Triage, hotlines, `U-0` and the service-id checks are plain code on every model. How well it asks and bundles depends on the model. |
| Two modes. | One: agent-led. |

### Build order

1. **Ack and triage.** `fan_out`, the streamed ack, triage at the start of the turn. Remove
   the mode toggle and relay mode.
2. **The agent loop and `ask_followups`.** Tools, the question library, held taps.
3. **Place.** `find_place` over the Regions typeahead.
4. **Case notes and bundles.** `addresses`, the coverage check, bundle ranking, the
   "What you told us" view.
5. **A simpler page.** One message box, the plan as "what you told us → what helps", and the
   developer details (V2 URLs, intent echoes, codes) behind a "Developer view" switch.

Each step keeps `make test` and `make test-e2e` green with no keys, using the scripted
model and recorded V2 answers.

## The AG-UI contract

| Feature | AG-UI event | Agent side | Page side |
| --- | --- | --- | --- |
| Ack and short message | `TEXT_MESSAGE_*` | the `ack` node, and `present_plan`'s sentences | the default chat message |
| Resource and emergency cards | `TOOL_CALL_*` | a UI tool call whose arguments are the card data | `useRenderTool` |
| Search results as a carousel | inside `show_resources`: its `ui` argument | an OpenUI Lang program, written by code | the OpenUI `Renderer` and the page's component library |
| Care plan, intent echo, V2 URLs | `STATE_SNAPSHOT` | the graph's shared state | `useAgent` |
| Emergency question, at once | `TOOL_CALL_*` (`ask_emergency`) | the `triage` node | `useRenderTool` |
| Follow-up questions | `TOOL_CALL_*` (`show_followups`): its `ui` is OpenUI Lang | `ask_followups`, checked and rewritten by code | `useRenderTool` and the follow-up library |
| Answers, add, dismiss, remove | held, then a state write (`taps`, `actions`) and a run | the `route` node | `agent.setState` |
| Start, end, errors | `RUN_STARTED`, `RUN_FINISHED`, `RUN_ERROR` | `ag-ui-langgraph` | loading and error states |

AG-UI fixes the envelope. The agent's Pydantic models fix what goes inside
(`apps/api/src/care_plan_api/contract.py`), and `packages/ui-types` is generated from them.
After changing a model, run `make types`. A test fails while the generated files are stale.

What a fork changes:

- **Another agent framework** only has to emit these events on `POST /agent`.
- **Another web server** only has to forward them (`apps/web/src/app/api/copilotkit`). This is
  where sign-in and rate limits go.
- **Another client** only has to read them and know the four UI tool names.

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
