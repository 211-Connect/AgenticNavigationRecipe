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
| The veteran | One need at a time: rent first, then "Next need" for jobs. Jobs are met at a place, so the agent asks where; "King County" becomes a Region, its outline on the map, and `region=` on the search. |
| Home from hospital | Urgency sets the order: the two needs for today come first, one at a time. Help that comes to the home needs a place too; a ZIP code is set with no lookup. |
| Shutoff notice | Same-day urgency. Triage's soft emergency question is a card, not a popup; a tap on it refines the plan. |
| WIC office | A named program, at a place. "Search without a place" searches anyway and never asks again. |
| Not safe at home | The emergency question comes first, as a popup with tap-to-call hotlines, while the model is still working. "Yes" sends U-0. |
| Not sure | The model is not confident, so it asks in its own words. A tap made while it works is held, then refines the plan; food is at a place, so the agent then asks where. |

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

One graph that builds the plan one need at a time (`apps/api/src/care_plan_api/graph.py`):

```
START ─► route
          ├─ card tap, skipped safety question ───────────────────────► END   (no model)
          ├─ Next need, every need done ────────────► wrap_up ────────► END   (no model)
          ├─ Next need, skip place, held taps ─┬─► ask_place ─────────► END   (no model)
          │                                    └─► agent ⇄ tools ─────► END   (no ack, no triage)
          └─ new message ─► fan_out ─► ack ───────────────────────────► END
                                    ─► triage ────────────────────────► END
                                    ─► agent ⇄ tools ─► (finish) ─────► END
```

### One need at a time

Every need the person names goes in the case, but one is **active** (`care_plan.focus`);
the rest wait. Code picks it (`plan_ops.refocus`): a safety need first once the person is
in danger, then urgency (`U-0` first, `U-X` last), then the order the person said them.

- Every search is for the active need, and only its cards are drawn. A search for a need
  that waits is not run; one for a need the person brings up in a later message makes it
  active (they asked for it now). A new `U-0` or `U-1` need takes the focus by itself.
- The page shows the needs as steps above the chat and map, with **Next need**. It is a
  card action (`next_need`): code marks the need done and makes the next one active, and
  the agent searches it with no new words (no ack, no triage). After the last need, code
  wraps up with no model call.
- Each need's status (`active`, `waiting`, `done`) is in the care plan the page reads.

### The place

A food bank, a clinic or a WIC office is a place the person goes; in-home care, home
repairs and rides come to them. Either way the search has to know where they are. Which
needs those are is a code table (`packages/sune/src/sune/place_needs.py`), not the model's
call, so the same need asks on every model. Phone and online help (benefits, legal advice
lines, rent and utility programs) needs no place.

- When the active need is in the table and the place is not known, code does not search
  it. It draws `ask_place` instead: "Where should I look for …? A county, ZIP code or city
  is enough." A county or a ZIP code is what people tell most easily; a street address is
  only used if they offer it.
- The answer is a new message (triage reads it too). The agent calls `find_place` with the
  words, then `set_place` with the result the person meant, or asks with a follow-up when
  two could fit. A ZIP code on its own is set at once. "Search without a place"
  (`skip_place`) searches anyway, and code never asks again.
- No wait in danger: once the person is in danger, safety help is searched with no place.
  After the hotlines and that list, code offers the place ("Want places closest to you?"),
  once; "Keep this list" declines it. Given, the agent searches again near them.
- Many safety services keep their address private: no pin, but a service area. Once the area
  is known, code checks each one's service-area outline (from the record) against it: those
  that serve it read "Serves your area", and one known not to moves to the end of the list,
  marked "Outside your area". The outlines stay on the server; only the answer is shared.
- A place given after a list searched without one (the need needs no place, or the person
  skipped it, then named a town) makes code search the active need again near them, in the
  step that sets it. A `present_plan` in that same step is sent back to pick from the new
  results. The model is not left to pick near ones from the old list by name.
- Once the place is known, code holds the list near it: services in or within 15 miles of the
  area keep the agent's order, the farther ones follow nearest first, and ones over 50 miles
  away are left off when something near is listed (a widened search's farther finds stay). A
  Region is measured from its outline, never its centroid. The step notes give each service's
  town and distance, so the agent can keep "close to Seattle".
- The lookup favours the tenant's states: `V2_HOME_STATES`, or else the states the tenant's own
  services are in, learned with one search per server start (`tenant_states` in "V2 calls").
  A favour, not a filter, since people cross state lines: "King County" means WA for a WA tenant.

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
   | `update_case` | Needs, urgency per need, characteristics, barriers, case notes. | Checks every code against SUNE, writes the care plan, and picks the active need. |
   | `find_place` | The person's words for a place. | Calls the Regions typeahead (a spelled-out state becomes its `states` bias), or Mapbox for a street address. Sets a lone ZIP code at once. |
   | `set_place` | One id `find_place` returned. | Fetches the Region's GeoJSON outline for the map and keeps the id for `region=`. |
   | `search_v2` | The active need, a query. | Builds the URL (the need's own urgency, `region=`, `clarify=never`, `U-0` once the person is in danger, the case-note check), calls V2, files the hits, returns a short list. Waits for a place when the need is met near the person. |
   | `ask_followups` | 1 to 3 questions, as an OpenUI Lang program. | Parses it against the question library, drops it if anything is outside it or the rules, writes it again, and draws it without blocking. |
   | `present_plan` | Service ids, best first, and one or two sentences. | Draws only the active need's services, only ones a V2 answer sent, and the sentences (never a phone number). Fetches the full records of just those services (see "Service details"). Ends the turn. |

   Limits per turn: 4 searches, 3 follow-up questions, 6 model steps. A limit reached
   means code presents what was found (`finish`).
4. **Taps are held.** An answer to a follow-up or to the emergency question, and a card
   action, wait on the page while a run goes (`apps/web/src/lib/hold.ts`), then go as the
   next run's input: `actions` and `taps` in shared state. A follow-up group goes when
   every question in it has an answer, or on "Send my answers". Words typed in the
   own-words box are a new message, so triage runs on them.
5. **The safety question is asked once a conversation.** Triage still sends every typed
   message to V2, which sends its question again even for a ZIP code (seen live on
   2026-11-26). Once the person has answered or skipped it, code does not draw it again.
   "Yes, I am in danger" still sets `U-0` and the hotlines, and the model can still send
   `immediate_danger`.
6. **Follow-ups are asked once.** Code drops a follow-up that asks where the person is (the
   place card does that) or repeats a question already asked.
7. **Emergency answers are code.** "Yes, I am in danger" sets `danger`, and code searches at
   once with `urgency=U-0`, not the model: the safety need (its list refreshed, its urgency set
   to U-0, so it reads "Immediate danger"), or the person's own words when none is recorded.
   V2's hotline card closes the question (its `replaces` field), drawn once. Every later search
   sends `urgency=U-0` too. "No, I am safe…" sets the urgency of needs that had none. A skip
   costs no model call.

There are no interrupts: every question is a card that stays on the page, and its answer
is the next run's input.

### One mode

There is one path: the model fills `needs` and `urgency` and sends `clarify=never`, so only
V2's emergency question can come back. When the model is not confident about any need, it
asks its own follow-up questions; it can also search by words only.

### Refining questions

A first request is often a service's short name ("food bank"), whoever is asking. Once a need
has a list, the agent writes 1 to 3 refining questions in `present_plan` (`refine`), and the
page offers them in a corner card: "We may be able to find better help."

- **Narrowing** tightens the active need: who it is for, this week or ongoing, what fits. The
  answer goes into the case, and the agent searches the need again.
- **Broadening** follows SUNE's map, which the step notes give the agent for the active need:
  the needs next door in its category, more general help, or a separate category. A choice's
  value is a SUNE need code, so a tap adds that need in code. It waits its turn (one problem at
  a time) unless it is for today.
- One question at a time. While a question waits under the need (a clarifying follow-up or
  the place card), the corner holds no refining questions or 211 handoff beside it, and the
  server holds back refining questions written in the same turn as a clarifying one: they come
  with the next list.
- Only questions whose answer would change the search; never one that confirms the help the
  person already asked for.
- Offered once per need, never while the person is in danger. Checked like every follow-up
  (one `_followups` path): no safety, place or identity questions, nothing asked twice.
- A narrowing answer can change the kind of help: "food bank" for a grandfather over 70 who
  cannot get out, every week, becomes home-delivered meals (the need is corrected with
  `replaces` and searched again).
- A question with no choices (`Question("…", [], false)`) is answered in the person's own words.
- **When the plan is done** (every need has a service in it, or the person moved past it), code
  starts one more turn: the agent closes, the corner says "Your care plan is ready." with a
  **Make my PDF** button, and asks 1 or 2 questions about longer-term help (`explore`): a yes adds
  that need. Once a conversation; `care_plan.ready` records it.
- The agent's clarifying questions (before or while it searches) are unchanged. V2's own
  question is only the safety check (`ask_emergency`).

### Service details

A V2 hit holds enough for a list row. **Details** on a row (and a service's name in the plan)
opens everything the 211 record says, laid out like Norse's resource page (`/search/:id`): a
posted notice, the description, hours, how to apply, who can get help, what to bring, fees,
every phone number and contact, the address, the area served, languages and the record's
source and last check.

- Code fetches those records once the agent lists the services: one
  `POST /resource/batch` for the ids `present_plan` kept (and for a "Show more" page), never
  for the rest of the pool. The call is in "V2 calls" as `resource_details`.
- The resource routes are keyed by a hit's `_source.service_at_location_id`; its `_id` (the
  service id) answers 404. They read the tenant and the language from `x-tenant-id` and
  `accept-language`.
- A failed fetch costs only the details: the card shows what the search sent, and says so.
- Set `RESOURCE_PAGE_URL` (for example `https://wa211.org/en/search/{id}`) to link each
  record to the 211's own page.
- Offline, the records are built from the recorded hits (`offline.record_of`).

The plan's **PDF** is drawn in the browser with [react-pdf](https://react-pdf.org) and saved
as `care-plan-YYYY-MM-DD.pdf`: the services under each need with their full details, the
session id to give 211, and the needs still open. The renderer loads on the first tap.

### Tracing (optional)

Agent runs can be traced to [LangSmith](https://smith.langchain.com): set
`LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY` in `.env` (see `.env.example`). Each turn is
one `care_plan` run, with every node, model call and tool inside it, grouped by conversation
(LangGraph's `thread_id`). Runs go to `LANGSMITH_AGENT_ID` / `LANGSMITH_AGENT_ENVIRONMENT` when
both are set, else to `LANGSMITH_PROJECT`. Without the keys nothing is traced and nothing
changes. `/health` says which tracer is on.

Tracing sits behind a small adapter (`apps/api/src/care_plan_api/tracing.py`): a tracer is
`callbacks()`, `metadata()` and `flush()`, bound to the compiled graph. For another framework,
write that class (most ship a LangChain callback handler), add it to `TRACERS`, and set
`TRACING=<name>`. A trace holds what the person said about their situation, so send it only to
an account allowed to keep that.

## Planned: the next flow

**Status: agreed on 2026-11-26.** Steps 1 (ack and triage, one mode), 2 (the agent loop,
`ask_followups`, held taps) and 3 (place, over the Regions API) are built, with two
additions agreed the same day: one need at a time, and the map. "How a turn works" above
describes them. Steps 4 and 5 are not built yet.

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

Built (`packages/v2_client/src/v2_client/regions.py`). Both Regions routes take the V2 key
through the gateway (Norse-API #380, on dev from 2026-11-26), with `x-api-version: 1` and
no tenant (Regions are not tenant data):

```
GET {V2_BASE_URL}/v1/internal/regions?q=king county&states=WA&limit=5    the typeahead
GET {V2_BASE_URL}/v1/internal/regions/county:53033                      one Region and its GeoJSON
x-api-key: <your V2 key>
```

The typeahead answers `{ items: [{ id, type, name, state, centroid }] }`, and the `id` goes
into `region=` on search. The lookup answers the same with `geometry` (Polygon or
MultiPolygon) and, for counties, an `attribution` the map shows. The agent server makes
both calls; the browser never sees the key. A 5-digit ZIP needs no typeahead: it is
`zip:98101`.

- The typeahead needs every word to match, and names hold the postal code ("King County,
  WA"), so "King County, Washington" finds nothing as typed. Code sends the state as
  `states` and the rest as `q`. `V2_HOME_STATES` biases the rest.
- It has no cities, but a city finds its ZIP codes ("98101 — Seattle, WA").
- The public `GET /v1/regions/{id}` answers the same body but wants an `x-tenant-id`
  header (checked live on 2026-11-26); the internal route is used.
- A street address goes to Mapbox forward geocoding, only when the words look like an
  address, the Regions API found nothing, and a Mapbox key is set.

- ZIP centroids on dev are not reliable: on 2026-11-26 every `981xx` ZIP had the same
  point, the middle of King County. A county's centroid is often in its empty half. So a
  Region keeps no point, and a distance is shown only from a street address.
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
3. **Place.** `find_place` over the Regions typeahead. Built, with one need at a time and the map.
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
| "Where should I look?" | `TOOL_CALL_*` (`ask_place`) | the `ask_place` node, or the place gate in `tools` | `useRenderTool` (`ask-place-card.tsx`) |
| The map, the steps | `STATE_SNAPSHOT` | `care_plan.focus`, each need's `status` and candidates' `coords`, `care_plan.place.geometry` | `useAgent` (`lib/map-data.ts`) |
| Care plan, intent echo, V2 URLs | `STATE_SNAPSHOT` | the graph's shared state | `useAgent` |
| Emergency question, at once | `TOOL_CALL_*` (`ask_emergency`) | the `triage` node | `useRenderTool` |
| Follow-up questions | `TOOL_CALL_*` (`show_followups`): its `ui` is OpenUI Lang | `ask_followups`, checked and rewritten by code | `useRenderTool` and the follow-up library |
| Answers, add, dismiss, remove, next need, skip place | held, then a state write (`taps`, `actions`) and a run | the `route` node | `agent.setState` |
| Start, end, errors | `RUN_STARTED`, `RUN_FINISHED`, `RUN_ERROR` | `ag-ui-langgraph` | loading and error states |

AG-UI fixes the envelope. The agent's Pydantic models fix what goes inside
(`apps/api/src/care_plan_api/contract.py`), and `packages/ui-types` is generated from them.
After changing a model, run `make types`. A test fails while the generated files are stale.

What a fork changes:

- **Another agent framework** only has to emit these events on `POST /agent`.
- **Another web server** only has to forward them (`apps/web/src/app/api/copilotkit`). This is
  where sign-in and rate limits go.
- **Another client** only has to read them and know the five UI tool names.

## Search results: one list per need, edited in place

The page shows results as **one prioritized list per need**, beside the map (on a phone, the
Results view: the map above the list). It is not drawn in the chat. The agent edits it:
`present_plan`'s `service_ids` set the need's `shown` list, best first, from the pool of
every hit for that need so far (`candidates`, newest search first). A new search adds to
the pool; it does not wipe it.

- The list is drawn from shared state, keyed by service, so a new search reorders or adds
  to it in place: nothing jumps while the person adds services, and no service is listed
  twice. A service just added to the list says "New" for a few seconds.
- Code draws `show_resources` only when a need's list changed. The chat shows it as one
  line, "Your list for … : 5 services, best first", with **See the list**.
- The active need's list is on top, numbered; the map's circles carry the same numbers.
  Needs that wait are named; needs that are done fold away, their lists still usable.

### One service, several locations

V2 returns one hit per location (a service at location), and in this data each location
has its own `service_id`. Code groups them by service name and organization
(`Resource.service_key`): the list shows one row per service, with the location the
person picked, else the closest one (from a street address), else the agent's.

- The row says "Offered at 3 locations" and picks one with a tap (`pick_location`, a card
  action: no model call). Add adds the location shown.
- On the map, the shown location is the dark numbered pin; the service's other locations are
  light pins with the same number. Hovering a pin labels it and lights its row (and a row
  lights its pin); its popup adds it, or "Use this location".
- The agent reads one entry per service with its `locations`, and can ask "Which one is
  easiest for you to get to?" with each location's id as a choice's value; code picks
  the tapped one.

### Virtual services

A hit whose `location.physical_address.type` is `virtual` has no address and no point:
online, by phone, or at a private location. Its row says **Virtual: no location to visit,
so it is not on the map**, has no Directions, and the map says how many on the list it
cannot show. The model is told, so it can say "this one is by phone".

The `show_resources` call still carries the OpenUI carousel below, for a client that wants
cards in the chat; this page does not draw it there.

### The OpenUI carousel (in the contract)

Search results are described as a carousel of options, one carousel per need. The person picks an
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

## The map

The right side of the page is a map, drawn the way Norse draws its search map
(`apps/web/src/components/map/`, ported from Norse's MapLibre adapter): the same style
(`NEXT_PUBLIC_MAPLIBRE_STYLE_URL`, with the pmtiles protocol), the same circles that grow
with the zoom, popup card, zoom buttons, legend and search-area outline (`#2563eb`).

- **Dark circles** are the options for the active need, like the results on Norse's list
  page. **Light circles** are services already in the plan, from any need. Services at one
  address share a circle, and its popup lists them.
- The person's **area** is the Region's outline from the Regions API. The view frames the
  area and the active need's options together, since an area search also lists services
  that only serve the area. A street address is a yellow pin.
- A popup can add the service to the plan, as its card does, and opens directions.
- Without a style URL the map draws on a plain background, so pins and areas still show.
  `next.config.ts` reads `NEXT_PUBLIC_MAP*` from the root `.env`; Docker takes the style
  URL as a build argument.
- What the map shows is a pure function of the shared state (`apps/web/src/lib/map-data.ts`).

The care plan and case notes are folded away: **Plan and notes** in the header opens them.
It shows each fact at its grain:

| Grain | What | Where in the care plan |
| --- | --- | --- |
| Whole conversation | Stance (who is searching, for whom), eligibility factors (characteristics), the area, case notes | `care_plan.stance_*`, `characteristics`, `place`, `case_notes` |
| Per need | Urgency, barriers, status, services added | `care_plan.needs[].urgency`, `barriers`, `status`, `resources` |

Case notes are at the conversation grain today: not filed under a need. Filing them under
needs is step 4 of the plan above.

## Phone first

The page is laid out for a phone first and widens from there.

- **Phone:** the chat has the whole screen, and **Chat | Map** in the header swaps it for the
  map. Both stay mounted, so each keeps its place. The Map button counts the options waiting
  on it. The needs' steps and **Next** stay above both. The care plan is a sheet that rises
  from the bottom, opened from a button in the header that keeps a count of the services
  added. A carousel shows one option with the next peeking in, and a swipe picks. A card's
  main action spans the card. Details and the emergency question open as full-width sheets.
- **From 768px:** the map sits beside the chat and the plan slides in from the right. The
  carousel gets arrows, and controls tighten for a pointer.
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
- A place is asked for only when the active need is met near the person, a county or ZIP
  code first, and "Search without a place" is always offered. A street address reaches
  Mapbox only when the person typed one and a key is set.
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
| `DEMO_OFFLINE` | `1` for the scripted model and recorded V2 answers (and Regions answers, `fixtures/regions/`). |
| `V2_HOME_STATES` | Postal codes the place lookup ranks first, such as `WA`. A bias, not a filter. |
| `NEXT_PUBLIC_MAPLIBRE_STYLE_URL` | The map style (public). Empty: a plain background. |
| `NEXT_PUBLIC_MAPBOX_API_KEY` | Optional. The agent server geocodes a typed street address with it. |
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
- The Regions typeahead has no cities of its own; a city finds its ZIP codes. Street
  addresses need a Mapbox key.
- The circles on the map are reachable by mouse and touch, not by keyboard. The same
  services are in the chat's carousel, which is.
- Stance, characteristics and barriers are extracted and shown as "coming soon". V2 does not
  read them yet.
- No stored conversations, English interface only.
