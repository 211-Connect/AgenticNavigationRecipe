"""The care plan agent: one LangGraph graph that builds the plan one need at a time.

    START -> route
              |- card tap, emergency skip -------------------------------> END (no model)
              |- next need, all done ------------------------> wrap_up --> END (no model)
              |- next need, skip place, held taps -+-> ask_place ---------> END (no model)
              |                                    '-> agent <-> tools --> END
              '- new message -> fan_out -> ack ----------------------------> END
                                        -> triage -------------------------> END
                                        -> agent <-> tools --> (finish) --> END

One need at a time: the case holds every need, and one is active (`care_plan.focus`):
the most urgent, then the first said. Searches and cards are for the active need only.
"Next need" on the page closes it and starts the next one. A need met at or from a place
near the person (sune.place_needs) is not searched until code knows where the person is:
`ask_place` asks, and `find_place`/`set_place` turn the answer into a Region id and its
outline (the Regions API), or a street address into a point.

* route    applies card actions and the taps held on the page, then picks a branch.
* fan_out  a new message starts three branches at once:
           ack     one or two short sentences, streamed, before any search;
           triage  V2's emergency check on the person's own words. Its question is drawn
                   the moment V2 answers (the ask_emergency card), ahead of everything;
           agent   the tool loop.
* agent    one model step: tool calls only (update_case, search_v2, ask_followups,
           present_plan).
* tools    code runs them: checks every code against SUNE, builds and sends the V2 URLs,
           checks follow-up questions against the library, checks every presented service
           came from a V2 answer, and draws the cards.
* finish   a limit was reached: present what was found.

Triage, the hotlines, U-0 and the service-id check are plain code: the model never writes
a hotline or a crisis question, and no case note reaches a search query.
"""

from __future__ import annotations

import asyncio
import json
import re
import uuid
from typing import Annotated, Any, TypedDict

from langchain_core.callbacks.manager import adispatch_custom_event
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from pydantic import ValidationError
from sune import (
    CASE_TOOL_NAME,
    UNKNOWN_NEED,
    URGENCY_CODES,
    CarePlan,
    CarePlanUpdate,
    CodeDetail,
    IntentEcho,
    Place,
    PlanNeed,
    SearchSignal,
    V2Call,
    build_query,
    is_need,
    label_of,
    need_label,
    place_kind,
    sanitize,
    words_for,
)
from sune import (
    needs as sune_needs,
)
from v2_client import (
    Answer,
    Question,
    RegionSummary,
    SearchParams,
    V2Client,
    V2Error,
    emergency_question_of,
    hotlines_of,
    is_region_id,
    placement_of,
    region_url,
    regions_url,
    split_state,
    total_of,
    visible_options,
    zip_of,
)

from .agent_tools import (
    ASK,
    FIND_PLACE,
    PRESENT,
    SEARCH,
    SET_PLACE,
    AskArgs,
    FindPlaceArgs,
    PresentArgs,
    SearchArgs,
    SetPlaceArgs,
)
from .contract import (
    ASK_EMERGENCY,
    ASK_PLACE,
    SHOW_EMERGENCY,
    SHOW_FOLLOWUPS,
    SHOW_RESOURCES,
    Action,
    AskPlaceArgs,
    FollowUpChoice,
    FollowUpQuestion,
    Hotline,
    SafetyCheckArgs,
    SafetyOption,
    ShowEmergencyArgs,
    ShowFollowupsArgs,
    ShowResourcesArgs,
    Tap,
)
from .followups import PHONE_LIKE, FollowUpError, parse, write_program
from .followups import Choice as OpenChoice
from .geocode import Geocoder, looks_like_address, parse_point_id
from .models import AgentStep, PlanModel
from .openui import resource_carousel
from .plan_ops import (
    GENERAL_NEEDS,
    SHOW_MORE,
    advance,
    apply_action,
    apply_answer,
    apply_update,
    attach_details,
    broader_need,
    covers,
    details_from_record,
    file_results,
    keep_near,
    missing_details,
    params_from_url,
    place_gate,
    plan_settled,
    rank_by_area,
    record_signal,
    refocus,
    searched_near,
    states_of_hits,
    sune_map,
    switch_focus,
    where_text,
)
from .prompts import AGENT_NOTES
from .settings import Settings
from .systemone import (
    FIT_LIMIT,
    NONE_OF_THESE,
    Decider,
    Fit,
    Reading,
    Service,
    fit_requests,
    fits_of,
    list_fit,
    read_request,
    reading_of,
    thresholds_for,
)

CHECK_LIMIT = 1
#: The search code runs itself when the place comes after a list searched without one.
RESEARCH_ID = "code-search-near"
MAX_QUERY_CHARS = 500
#: Limits per turn. A limit reached means the agent presents what it has.
SEARCH_LIMIT = 4
QUESTION_LIMIT = 3
STEP_LIMIT = 6
MAX_MESSAGE_CHARS = 400
FALLBACK_MESSAGE = "Here is what I found. Tap a card to add it to your plan."
NOTHING_MESSAGE = "I have not found services yet. Tell me a little more about what you need."
WRAP_UP_MESSAGE = ("That is every need you told me about. Your plan holds what you added. "
                   "Tell me if there is anything else.")
PLACE_OPTIONS = 5
#: The one search that learns where the tenant's services are (see _home_states).
TENANT_PROBE_QUERY = "help"
TENANT_PROBE_LIMIT = 50
#: Refining questions per need, offered once, after its list.
REFINE_LIMIT = 3
#: In danger the list never waits for a place; once the hotlines and the list are up, the
#: place is offered, once a conversation (`place_asked` holds this key).
DANGER_OFFER = "danger"
DANGER_PLACE = (
    "Want places closest to you?",
    ("The numbers above are open now. Your county, ZIP code or city finds shelters and help "
     "near you; many keep their address private but serve an area."),
)
#: The most services one need's list holds.
MAX_SHOWN = 10


def keep_known(old: dict[str, Any] | None, new: dict[str, Any] | None) -> dict[str, Any]:
    """The care plan's reducer: the newest plan, without losing what the person told us.

    The page sends its copy of the state with every run, and AG-UI takes it as the input. A
    copy one step behind would put back an older plan: a place the person gave, a need they
    named, would be gone. What code never takes away is kept from the plan already held:
    the place (and that they declined one), the needs, who is searching, the facts about the
    person, the case notes, danger. What code does take away (services added and removed,
    dismissals, the lists) follows the newest plan.
    """
    if not old:
        return new or {}
    if not new:
        return old
    merged = dict(new)
    if not merged.get("place") and old.get("place"):
        merged["place"] = old["place"]
    for flag in ("place_declined", "danger"):
        if old.get(flag) and not merged.get(flag):
            merged[flag] = True
    for key in ("stance_direction", "stance_relationship", "access_word"):
        if not merged.get(key) and old.get(key):
            merged[key] = old[key]
    for key, ident in (("characteristics", "code"), ("case_notes", "text"), ("passed_needs", None)):
        have = list(merged.get(key) or [])
        seen = {(item if ident is None else item.get(ident)) for item in have}
        for item in old.get(key) or []:
            if (item if ident is None else item.get(ident)) not in seen:
                have.append(item)
        merged[key] = have
    retired = set(merged.get("retired") or []) | set(old.get("retired") or [])
    merged["retired"] = sorted(retired)
    needs = [n for n in merged.get("needs") or [] if n.get("code") not in retired]
    codes = {n.get("code") for n in needs} | retired
    # N-X (the search service's own group) is the one need code drops on purpose.
    merged["needs"] = needs + [n for n in old.get("needs") or [] if n.get("code") not in codes and n.get("code") != "N-X"]
    return merged


class AgentState(TypedDict, total=False):
    messages: Annotated[list[AnyMessage], add_messages]
    #: Shared with the page (see contract.SharedState). Its reducer keeps what the person
    #: told us when the page's copy is behind (see keep_known).
    care_plan: Annotated[dict[str, Any], keep_known]
    actions: list[dict[str, Any]]
    taps: list[dict[str, Any]]
    v2_calls: list[dict[str, Any]]
    #: Agent bookkeeping.
    turn: int
    #: This run's tool calls and results. Not chat: never shown, reset every run.
    scratch: list[AnyMessage]
    steps: int
    searches: int
    #: Follow-up questions asked since the last new message.
    questions: int
    #: The values tapped for this run, when taps started it.
    tap_values: list[str]
    #: What the person tapped, as "question -> answer" lines, for the whole conversation.
    answers: list[str]
    #: Every follow-up question drawn, by id (a FollowUpQuestion).
    followups: dict[str, dict[str, Any]]
    ack_text: str
    #: Needs whose list already offered refining questions (once per need).
    refine_offered: list[str]
    #: The safety check drawn this turn (a SafetyCheckArgs).
    triage_question: dict[str, Any] | None
    #: The turn a hotline card (show_emergency) was last drawn.
    hotline_turn: int
    #: Need codes that got results in this run.
    found: list[str]
    presented: bool
    #: What started this run with no new words: `next` (next need) or `skip_place`.
    trigger: str | None
    #: Places find_place returned, by id, so set_place and a tapped choice can take one.
    place_options: dict[str, dict[str, Any]]
    #: Needs code already asked "Where should I look?" for.
    place_asked: list[str]
    #: Needs whose search was widened this turn because the model found nothing that helps,
    #: with the steps taken.
    widened_codes: list[str]
    widened_steps: dict[str, list[str]]
    #: The person answered (or skipped) V2's safety question. It is not asked again.
    safety_answered: bool
    #: The search the model asked for while the place was not known (a search_v2 call's args,
    #: with the need it was for). Code runs it once the person's words set the place.
    held_search: dict[str, Any] | None
    #: This message set the place in code (its name), and whether it said nothing else.
    place_from_words: str | None
    place_answer: bool
    #: This message declined code's place question ("I'd rather not say"), read by System One.
    place_declined_now: bool
    #: System One's fit for each service judged in this run, by id (a systemone.Fit's fields).
    judged: dict[str, dict[str, Any]]
    #: System One's reading of this message's case details, for the agent's notes.
    reading_note: str
    #: Follow-up questions answered (tapped, skipped or said in words), by id.
    closed: list[str]
    #: System One reads this message in the agent step (for the notes only), not in fan_out:
    #: nothing on screen waits on it, so the ack does not either.
    read_pending: bool


class SharedOutput(TypedDict, total=False):
    """What leaves the graph: STATE_SNAPSHOT carries these keys and no bookkeeping."""

    messages: Annotated[list[AnyMessage], add_messages]
    care_plan: dict[str, Any]
    actions: list[dict[str, Any]]
    taps: list[dict[str, Any]]
    v2_calls: list[dict[str, Any]]


def _humans(state: AgentState) -> list[HumanMessage]:
    return [m for m in state.get("messages", []) if isinstance(m, HumanMessage)]


def _text(message: AnyMessage) -> str:
    content = message.content
    if isinstance(content, str):
        return content
    return " ".join(p.get("text", "") for p in content if isinstance(p, dict))


def _hotline_card(check: SafetyCheckArgs, triaged: dict[str, Any] | None) -> ShowEmergencyArgs:
    """V2's hotline-only answer to a U-0 search. It closes the safety check triage drew."""
    return ShowEmergencyArgs(stem=check.stem, hotlines=check.hotlines, placement=check.placement,
                             v2_url=check.v2_url, replaces=triaged["id"] if triaged else None)


def _where(plan: CarePlan) -> dict[str, Any]:
    """The search's place: the Region when one is set, else the point."""
    if plan.place and plan.place.region:
        return {"region": tuple(plan.place.region)}
    if plan.place and plan.place.coords:
        return {"coords": plan.place.coords}
    return {}


def _safety_check(question: Question, url: str | None) -> SafetyCheckArgs:
    """V2's emergency question as the safety-check card: V2's words, V2's numbers."""
    return SafetyCheckArgs(
        id=question.id,
        placement=placement_of(question),
        stem=question.stem,
        options=[
            SafetyOption(label=o.label, value=o.value, description=o.description)
            for o in visible_options(question)
            if o.value and o.parameter
        ],
        hotlines=[Hotline(label=h.label, number=h.number) for h in hotlines_of(question)],
        v2_url=url,
    )


#: A follow-up that asks where the person is: code's place card asks that.
PLACE_QUESTION = re.compile(
    r"\b(zip|postal|county|city|town|address|neighbou?rhood|what area|which area|your area|"
    r"where (do|does|is|are) (you|she|he|they|your|her|his|their)\b[^?]*\b(live|living|stay|staying|located|based))",
    re.IGNORECASE,
)


def _norm(stem: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9 ]", "", stem.lower()).split())


def _trigger_key(state: AgentState, plan: CarePlan) -> str | None:
    """What started a run with no new words, for the scripted model: `next:N-WRK-01`."""
    trigger = state.get("trigger")
    return f"{trigger}:{plan.focus}" if trigger else None


def _safe_message(text: str | None, fallback: str) -> str:
    """The model's sentences, as plain code allows them: short, and never a phone number."""
    text = " ".join((text or "").split())[:MAX_MESSAGE_CHARS]
    if not text or PHONE_LIKE.search(text):
        return fallback
    return text


def _place_note(kind: str | None, label: str) -> tuple[str, str]:
    if kind == "comes_to_you":
        return ("Where do you live?",
                f"{label} comes to your home, so I need to know your area. A county, ZIP code "
                "or city is enough. A street address finds the closest.")
    return (f"Where should I look for {label.lower()}?",
            f"{label} is at a place you go to, so I need to know your area. A county, ZIP code "
            "or city is enough. A street address finds the closest.")


def build_graph(
    model: PlanModel,
    v2: V2Client,
    settings: Settings,
    checkpointer: Any = None,
    geocoder: Geocoder | None = None,
    decider: Decider | None = None,
):
    """Compile the graph. The model, the V2 client, the geocoder and the System One decider
    are passed in, so tests swap them all. No decider: the agent model judges everything."""
    limits = thresholds_for(decider.model) if decider is not None else None
    configured_states = tuple(s.strip().upper() for s in settings.v2_home_states.split(",") if s.strip())
    #: What the probe learned, once per process: the tenant's data does not change per person.
    learned_states: list[tuple[str, ...]] = []
    #: Service areas of the records fetched, by record id: kept here, not in the shared state
    #: (an outline is large), to tell whether a service with no pin covers the person's area.
    areas: dict[str, Any] = {}

    async def _home_states(calls: list[dict[str, Any]], turn: int) -> tuple[str, ...]:
        """The states the place lookup favours: V2_HOME_STATES, else the states the tenant's
        own services are in (one search, then cached). None offline: the recorded answers
        are not a tenant. A failed probe is tried again next time."""
        if configured_states:
            return configured_states
        if learned_states:
            return learned_states[0]
        if settings.demo_offline:
            return ()
        params = SearchParams(query=TENANT_PROBE_QUERY, clarify="never", limit=TENANT_PROBE_LIMIT)
        try:
            result = await v2.search(params)
        except V2Error as error:
            calls.append(V2Call(url=error.url, purpose="tenant_states", status=error.status,
                                query=params.query, turn=turn).model_dump())
            return ()
        states = states_of_hits(result.response.hits)
        calls.append(V2Call(url=result.url, purpose="tenant_states", query=params.query,
                            total=total_of(result.response), turn=turn).model_dump())
        learned_states.append(states)
        return states

    def plan_of(state: AgentState) -> CarePlan:
        raw = state.get("care_plan") or {}
        plan = CarePlan.model_validate(raw)
        plan.tenant_id = v2.tenant_id
        plan.locale = v2.locale
        return plan

    async def _draw(name: str, args: dict[str, Any], config: RunnableConfig) -> list[AnyMessage]:
        """Draw a card: a UI tool call whose arguments are the card data."""
        call_id = f"{name}-{uuid.uuid4()}"
        await adispatch_custom_event(
            "manually_emit_tool_call", {"id": call_id, "name": name, "args": args}, config=config
        )
        return [
            AIMessage(content="", id=call_id, tool_calls=[{"id": call_id, "name": name, "args": args}]),
            ToolMessage(content="shown", tool_call_id=call_id, id=f"{call_id}-result"),
        ]

    async def _activity(config: RunnableConfig, kind: str, text: str, **detail: Any) -> None:
        """What the agent is doing now, for the page: a CUSTOM event, sent the moment a step
        starts. Not chat and not state: nothing is kept, nothing reaches the model."""
        try:
            await adispatch_custom_event("agent_activity", {"kind": kind, "text": text, **detail}, config=config)
        except Exception:  # noqa: BLE001 - a status line must never cost the turn
            pass

    async def _say(text: str, config: RunnableConfig) -> AIMessage:
        message_id = f"message-{uuid.uuid4()}"
        await adispatch_custom_event(
            "manually_emit_message", {"message_id": message_id, "message": text}, config=config
        )
        return AIMessage(content=text, id=message_id)

    # ---- place: the Regions API ----

    async def _set_place(plan: CarePlan, place_id: str, options: dict[str, dict[str, Any]],
                         calls: list[dict[str, Any]], turn: int) -> str | None:
        """Set the person's place to a find_place result. Returns its name, or None."""
        point = parse_point_id(place_id)
        option = options.get(place_id) or {}
        if point is not None and place_id in options:
            plan.place = Place(label=option.get("name"), coords=point)
            return option.get("name")
        if not is_region_id(place_id) or (place_id not in options and not place_id.startswith("zip:")):
            return None
        try:
            region = await v2.region(place_id)
        except V2Error as error:
            calls.append(V2Call(url=error.url, purpose="place_outline", status=error.status,
                                turn=turn).model_dump())
            if place_id not in options:
                return None
            # The outline is for the map only: the search still takes the id.
            plan.place = Place(label=option.get("name"), region=[place_id])
            return option.get("name")
        calls.append(V2Call(url=region_url_of(place_id), purpose="place_outline", turn=turn).model_dump())
        label = option.get("name") if option.get("type") == "place" and option.get("name") else region.name
        plan.place = Place(
            label=label,
            region=[region.id],
            # A Region keeps no point: its centroid is not where the person is (a county's
            # is often in its empty half, and dev's ZIP centroids all share one point), so a
            # distance from it would mislead. Distances wait for a street address.
            geometry=region.geometry,
            attribution=region.attribution.text if region.attribution else None,
        )
        return label

    def region_url_of(place_id: str) -> str:
        return region_url(v2.base_url, place_id)

    async def _find_place(words: str, calls: list[dict[str, Any]], turn: int) -> list[dict[str, Any]]:
        """Up to 5 places for the person's words: Regions first, then a street address."""
        zip_code = zip_of(words)
        if zip_code:
            return [{"id": f"zip:{zip_code}", "name": zip_code, "type": "zip"}]
        found: list[dict[str, Any]] = []
        if not looks_like_address(words):
            name, state = split_state(words)
            states = (state,) if state else await _home_states(calls, turn)

            async def lookup(types: tuple[str, ...]) -> list[dict[str, Any]]:
                try:
                    result = await v2.regions(name, types=types, states=states, limit=PLACE_OPTIONS)
                except V2Error as error:
                    calls.append(V2Call(url=error.url, purpose="place_lookup", status=error.status,
                                        query=name, turn=turn).model_dump())
                    return []
                calls.append(V2Call(url=regions_url(v2.base_url, name, types, states, PLACE_OPTIONS),
                                    purpose="place_lookup", query=name, total=len(result.items),
                                    turn=turn).model_dump())
                return [_option(r) for r in result.items]

            # The typeahead ranks ZIP codes first: "seattle" gives five Seattle ZIP codes and
            # not the city. Cities and counties are asked for too, side by side, and lead.
            towns, any_kind = await asyncio.gather(lookup(PLACE_KINDS), lookup(()))
            seen: set[str] = set()
            for option in [*towns, *any_kind]:
                if option["id"] not in seen:
                    seen.add(option["id"])
                    found.append(option)
            found = found[:PLACE_OPTIONS]
            if state:
                # A state the person named is a bias for ranking; their place is in it.
                found.sort(key=lambda o: 0 if (o.get("state") or "") == state else 1)
        if not found and geocoder is not None:
            found = [{"id": p.id, "name": p.name, "type": "address", "centroid": {"lng": p.lng, "lat": p.lat}}
                     for p in await geocoder(words)]
        return found

    #: The Region kinds a person names a town by: a city (a Census place) or a county.
    PLACE_KINDS = ("place", "county")

    def _option(region: RegionSummary) -> dict[str, Any]:
        # A city's name comes without its state ("Seattle"): say it the way people do.
        name = region.name
        if region.type == "place" and region.state and "," not in name:
            name = f"{name}, {region.state}"
        return {"id": region.id, "name": name, "type": region.type, "state": region.state,
                "centroid": region.centroid.model_dump() if region.centroid else None}

    def _named(words: str, options: list[dict[str, Any]], plan: CarePlan | None = None,
               home: tuple[str, ...] = ()) -> dict[str, Any] | None:
        """The one city or county the words name exactly ("seattle" is Seattle, WA), when only
        one does. "King County" names two (TX and WA): then the one in the home states (the
        tenant's), or in the state the services found so far are in, if exactly one is; else
        none, and the agent asks."""
        name, state = split_state(words)
        key = " ".join(name.lower().split())
        exact = [o for o in options if o["type"] in PLACE_KINDS
                 and " ".join(o["name"].split(",")[0].lower().split()) == key
                 and (not state or (o.get("state") or "") == state)]
        if len(exact) > 1 and not state:
            known = set(home) or _found_states(plan)
            exact = [o for o in exact if (o.get("state") or "") in known]
        return exact[0] if len(exact) == 1 else None

    def _found_states(plan: CarePlan | None) -> set[str]:
        """The states of the services found in this conversation ("..., Seattle, WA 98104")."""
        states: set[str] = set()
        for need in plan.needs if plan else []:
            for c in need.candidates:
                match = re.search(r",\s*([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$", c.address or "")
                if match:
                    states.add(match.group(1))
        return states

    async def _ask_place(plan: CarePlan, config: RunnableConfig, optional: bool = False) -> list[AnyMessage]:
        need = plan.active_need
        if need is None:
            return []
        stem, note = DANGER_PLACE if optional else _place_note(place_kind(need.code), need.label)
        args = AskPlaceArgs(need_code=need.code, need_label=need.label, optional=optional,
                            kind=place_kind(need.code) or "visit", stem=stem, note=note)
        return await _draw(ASK_PLACE, args.model_dump(), config)

    def _centre(plan: CarePlan) -> tuple[float, float] | None:
        """A point for the person's area: their own, or the middle of the Region's outline."""
        if not plan.place:
            return None
        if plan.place.coords:
            return plan.place.coords
        geometry = plan.place.geometry or {}
        rings = geometry.get("coordinates") or []
        if geometry.get("type") == "MultiPolygon":
            rings = [polygon[0] for polygon in rings if polygon]
        elif geometry.get("type") == "Polygon":
            rings = rings[:1]
        points = [p for ring in rings for p in ring if isinstance(p, (list, tuple)) and len(p) >= 2]
        if not points:
            return None
        return (round(sum(p[0] for p in points) / len(points), 5), round(sum(p[1] for p in points) / len(points), 5))

    #: How far "nearby" reaches when the person's own area has nothing: about a city and the
    #: ZIP codes around it. V2's distance is in miles.
    NEARBY_MILES = 10

    def _branches(plan: CarePlan, code: str, base: SearchParams, lead: str):
        """Two ways to widen, tried side by side, each one boundary at a time:

        - area: the same need, farther out: within NEARBY_MILES of the area, then anywhere.
        - need: the area kept: the broader need, then general help (services that take
          one-off requests and refer people on).

        Each step: (what it did, the search, the needs it may match, what to say, the wider
        need's name, how far it reaches)."""
        need = plan.need(code)
        label = need.label if need else label_of(code)
        place = plan.place.label if plan.place else None
        local = bool(base.region or base.coords)
        near = f" near {place}" if place and local else ""
        area: list[tuple[str, SearchParams, tuple[str, ...], str, str | None, str]] = []
        if local:
            centre = _centre(plan)
            if centre:
                area.append((f"area: {place or 'your area'} → within {NEARBY_MILES} mi",
                             base.model_copy(update={"region": (), "coords": centre, "distance": NEARBY_MILES, "page": None}),
                             (), f"{lead} Looking for {label.lower()} within {NEARBY_MILES} miles…", None, "nearby"))
            area.append((f"area: {place or 'your area'} → anywhere",
                         base.model_copy(update={"region": (), "coords": None, "distance": None, "page": None}),
                         (), f"Looking for {label.lower()} farther away…", None, "anywhere"))
        wide: list[tuple[str, SearchParams, tuple[str, ...], str, str | None, str]] = []
        broad = broader_need(code)
        if broad:
            wide.append((f"need: {label} → {label_of(broad)}",
                         base.model_copy(update={"needs": (broad,), "query": None, "page": None}), (broad,),
                         f"Trying the broader need, {label_of(broad)}{near}…", label_of(broad), "place"))
        wide.append((f"need: {label} → general help",
                     base.model_copy(update={"needs": GENERAL_NEEDS, "query": None, "page": None}), GENERAL_NEEDS,
                     f"Trying general help{near}: people who help with one-off needs…", "general help", "place"))
        return {"area": area, "need": wide}

    async def _run_branch(plan: CarePlan, code: str, tag: str, steps, calls: list[V2Call], turn: int,
                          config: RunnableConfig, judged: bool) -> tuple[list[str], bool]:
        """One branch, one step at a time, until a step finds something for the need (by V2's
        match; for the model's own verdict, until a step finds anything new). Every answer is
        filed under the need, marked with how it was found."""
        need = plan.need(code)
        done: list[str] = []
        for step, wider, accept, says, wide_need, reach in steps:
            await _activity(config, "widening", says, need_code=code, branch=tag,
                            scope="anywhere" if reach == "anywhere" else "place" if reach == "place" else "nearby",
                            broad=wide_need)
            try:
                attempt = await v2.search(wider)
            except V2Error as error:
                calls.append(V2Call(url=error.url, purpose="search", status=error.status, urgency=wider.urgency,
                                    needs=list(wider.needs), query=wider.query, turn=turn))
                continue
            calls.append(V2Call(url=attempt.url, purpose="search", urgency=wider.urgency, needs=list(wider.needs),
                                query=wider.query, total=total_of(attempt.response),
                                weak_match=attempt.response.weak_match, turn=turn))
            done.append(step)
            before = {c.id for c in need.candidates} if need else set()
            url, query = (need.v2_url, need.query) if need else (None, None)
            file_results(plan, [code], attempt.response, attempt.url, need.query if need else None)
            need = plan.need(code)
            if need is not None:
                # The need's own search stays its search: a wider answer only adds to the pool.
                need.v2_url, need.query = url or need.v2_url, query or need.query
                ids = {h.id for h in attempt.response.hits}
                for c in need.candidates:
                    if c.id in ids and c.id not in before:
                        c.found_by = tag  # type: ignore[assignment]
            fresh = bool(need and any(c.found_by == tag for c in need.candidates))
            if covers(attempt.response, code, accept) or (judged and fresh):
                return done, True
        return done, False

    async def _widen_both(plan: CarePlan, code: str, base: SearchParams, calls: list[V2Call], turn: int,
                          config: RunnableConfig, lead: str, judged: bool) -> dict[str, tuple[list[str], bool]]:
        """Both branches at once: neither waits for the other, and the agent judges what each
        found. Returns, per branch, the steps it took and whether it found something."""
        branches = _branches(plan, code, base, lead)
        names = [name for name, steps in branches.items() if steps]
        outcomes = await asyncio.gather(*(_run_branch(plan, code, name, branches[name], calls, turn, config, judged)
                                          for name in names))
        return dict(zip(names, outcomes))

    def _widened_note(plan: CarePlan, code: str, outcome: dict[str, tuple[list[str], bool]]) -> str:
        need = plan.need(code)
        label = need.label if need else label_of(code)
        place = plan.place.label if plan.place else "the person's area"
        area_found = outcome.get("area", ([], False))[1]
        need_found = outcome.get("need", ([], False))[1]
        return (
            f" Code widened the search two ways at once: the same need farther from {place} "
            f"({'found some' if area_found else 'nothing'}), and broader or general help near {place} "
            f"({'found some' if need_found else 'nothing'}). Each service says how it was found: "
            "found=area is the right kind of help, farther away; found=need is near, more general. "
            "Judge them, then present: service_ids for the ones that do this kind of help (wherever they "
            "are), nearby_ids for near ones that could help or connect the person, and lead for which "
            "group to show first from the kind of help. Say it plainly, for example: if you can travel, "
            "this one does what you need; if you need something close, call this one: it can help or "
            "connect you."
        )

    async def _widen(plan: CarePlan, code: str, params: SearchParams, result: Any, response: Any,
                     calls: list[V2Call], turn: int, note: str, config: RunnableConfig) -> tuple[Any, Any, str]:
        """V2 matched nothing to the need: widen both ways at once (_branches). Either finding
        something is a widened search; neither is a possible service gap. The first answer is
        filed as the need's own search, after the wider ones."""
        need = plan.need(code)
        label = need.label if need else label_of(code)
        place = plan.place.label if plan.place else None
        file_results(plan, [code], response, result.url, params.query)
        outcome = await _widen_both(plan, code, params, calls, turn, config,
                                    f"Nothing for {label.lower()}{f' near {place}' if place else ''}.", judged=False)
        steps = [s for name in ("need", "area") for s in outcome.get(name, ([], False))[0]]
        if any(found for _, found in outcome.values()):
            await _activity(config, "found", "Found some by searching wider", need_code=code)
            record_signal(plan, SearchSignal(kind="widened", need_code=code, need_label=label, place=place,
                                             steps=steps, query=params.query, url=result.url, turn=turn))
            return result, response, note + _widened_note(plan, code, outcome)
        await _activity(config, "gap", "Nothing fits, even searching wider. Flagged as a possible service gap.",
                        need_code=code, scope="anywhere")
        record_signal(plan, SearchSignal(kind="service_gap", need_code=code, need_label=label, place=place,
                                         steps=steps, query=params.query, url=result.url, turn=turn))
        return result, response, note + (
            f" Nothing covers {label}{f' near {place}' if place else ''}, even after widening"
            f"{f' ({chr(59).join(steps)})' if steps else ''}. It is recorded as a possible service gap. Say so "
            "plainly; offer what came back only as a place that may refer them on, and suggest calling 211."
        )

    async def _widen_judged(plan: CarePlan, code: str, calls: list[V2Call], turn: int,
                            config: RunnableConfig) -> list[str]:
        """The model read the results and none help: widen both ways at once, as code does,
        filing every answer, and hand the model the new ones to judge."""
        need = plan.need(code)
        if need is None or not need.v2_url:
            return []
        base = params_from_url(need.v2_url)
        rejected = set(need.shown)
        outcome = await _widen_both(plan, code, base, calls, turn, config,
                                    f"None of these help with {need.label.lower()}.", judged=True)
        need = plan.need(code)
        if need is not None:
            # New ones first: what the model already turned down goes to the back of the pool.
            need.candidates = [c for c in need.candidates if c.id not in rejected] + [c for c in need.candidates if c.id in rejected]
        return [s for name in ("need", "area") for s in outcome.get(name, ([], False))[0]]

    async def _details(plan: CarePlan, ids: list[str], turn: int) -> V2Call | None:
        """The full records of the services just listed, in one call, so a card's Details shows
        what Norse's resource page shows. Only those: the rest of the pool is never fetched.
        A failed fetch costs nothing but the details; the card keeps what the search sent."""
        keys = missing_details(plan, ids)
        if not keys:
            return None
        try:
            batch = await v2.resources(keys)
        except V2Error as error:
            return V2Call(url=error.url, purpose="resource_details", status=error.status, turn=turn)
        for key, record in batch.data.items():
            area = record.model_dump().get("serviceArea")
            if isinstance(area, dict) and area.get("coordinates"):
                areas[key] = {"type": area.get("type"), "coordinates": area["coordinates"]}
        page = settings.resource_page_url
        details = {
            key: details_from_record(record, page.replace("{id}", key) if page else None)
            for key, record in batch.data.items()
        }
        attach_details(plan, details)
        return V2Call(url=v2.resources_url(), purpose="resource_details", total=len(details), turn=turn)

    async def _danger_search(plan: CarePlan, words: str, triaged: dict[str, Any] | None,
                             calls: list[dict[str, Any]], turn: int, config: RunnableConfig) -> list[AnyMessage]:
        """"Yes, I am in danger": code searches with urgency U-0 at once, not the model. The
        safety need (when one is recorded) is searched again, its list refreshed and its urgency
        set to U-0; with none, the person's own words. V2's hotline-only answer becomes the card
        that closes the safety check. The agent still runs after it, to say a few words."""
        need = next((n for n in plan.needs if n.code.startswith("N-SAF") and n.origin != "v2_inferred"), None)
        if need is not None:
            need.urgency = "U-0"  # type: ignore[assignment]
        params = SearchParams(
            query=(need.query if need else None) or words[:MAX_QUERY_CHARS] or None,
            needs=(need.code,) if need else (), urgency="U-0", clarify="never",
            limit=settings.result_limit, **_where(plan),
        )
        try:
            result = await v2.search(params)
        except V2Error as error:
            calls.append(V2Call(url=error.url, purpose="search", status=error.status, urgency="U-0",
                                needs=list(params.needs), query=params.query, turn=turn).model_dump())
            return []
        response = result.response
        calls.append(V2Call(url=result.url, purpose="search", urgency="U-0", needs=list(params.needs),
                            query=params.query, total=total_of(response), weak_match=response.weak_match,
                            turn=turn).model_dump())
        if need is not None:
            file_results(plan, [need.code], response, result.url, params.query)
        question = emergency_question_of(response)
        check = _safety_check(question, result.url) if question else None
        if check is None or check.options:
            return []  # no hotline-only answer: the numbers on the safety check stay on screen
        return await _draw(SHOW_EMERGENCY, _hotline_card(check, triaged).model_dump(), config)

    async def _show_more(plan: CarePlan, need: PlanNeed, calls: list[dict[str, Any]], turn: int) -> None:
        """The next page of the need's last search, same parameters: what is new joins the end
        of its list, so nothing already there moves."""
        params = params_from_url(need.v2_url or "", next_page=True)
        try:
            result = await v2.search(params)
        except V2Error as error:
            calls.append(V2Call(url=error.url, purpose="search", status=error.status, urgency=params.urgency,
                                needs=[need.code], query=params.query, turn=turn).model_dump())
            return
        response = result.response
        before = list(need.shown)
        file_results(plan, [need.code], response, result.url, need.query)
        fresh = [c.id for c in need.candidates if c.id not in before and c.id not in plan.dismissed]
        need.shown = before + fresh[:SHOW_MORE]
        calls.append(V2Call(url=result.url, purpose="search", urgency=params.urgency, needs=[need.code],
                            query=params.query, total=total_of(response), weak_match=response.weak_match,
                            turn=turn).model_dump())
        fetched = await _details(plan, fresh[:SHOW_MORE], turn)
        if fetched is not None:
            calls.append(fetched.model_dump())

    # ---- route: what arrived ----

    async def _apply_picked(plan: CarePlan, question: dict[str, Any], picked: list[str], answers: list[str],
                            options: dict[str, Any], calls: list[dict[str, Any]], turn: int,
                            said: bool = False) -> CarePlan:
        """One answer to a follow-up question, tapped or said in words: kept for the agent's
        notes, and a choice that means something to code applied in code. A place find_place
        returned sets the place; a location of a listed service picks it; a broadening need
        code joins the case and waits its turn."""
        labels = {NONE_OF_THESE: "None of these", **{c["value"]: c["label"] for c in question["choices"]}}
        refining = " (refining the list)" if question.get("purpose") == "refine" else ""
        words = " (said in their own words)" if said else ""
        answers.append(f"{question['stem']}{refining} -> {', '.join(labels[v] for v in picked)}{words}")
        for value in picked:
            if question.get("purpose") in ("refine", "explore") and is_need(value) and plan.need(value) is None:
                plan = apply_answer(plan, Answer(needs=[value]), turn)
            elif value in options:
                await _set_place(plan, value, options, calls, turn)
            elif any(c.id == value for n in plan.needs for c in n.candidates):
                plan = apply_action(plan, Action(type="pick_location", resource_id=value))
        return plan

    async def route(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        plan = refocus(plan_of(state))
        trigger: str | None = None
        v2_calls = list(state.get("v2_calls") or [])
        drawn: list[AnyMessage] = []
        hotline_turn = state.get("hotline_turn", -1)
        for raw in state.get("actions") or []:
            action = Action.model_validate(raw)
            if action.type == "next_need":
                # Only the need the button was drawn for: a double tap must not skip one.
                if plan.focus and action.need_code in (None, plan.focus):
                    plan = advance(plan)
                    trigger = "next"
            elif action.type == "skip_place":
                plan.place_declined = True
                trigger = "skip_place"
            elif action.type == "focus_need":
                # The person picked a need that waits: it is the one worked on now. One that
                # already has a list needs no new search; one with none starts like Next need.
                target = plan.need(action.need_code or "")
                if target is not None and target.status == "waiting":
                    plan = switch_focus(plan, target.code)
                    plan.focus_pinned = True
                    if not target.shown:
                        trigger = "next"
            elif action.type == "show_more":
                need = plan.active_need
                if need is not None and need.v2_url:
                    await _show_more(plan, need, v2_calls, state.get("turn", 0))
            else:
                plan = apply_action(plan, action)
        acted = {Action.model_validate(raw).type for raw in state.get("actions") or []}
        closing = bool(not plan.ready and acted & {"add", "next_need"} and plan_settled(plan)
                       and trigger in (None, "next"))
        if closing:
            # Every need is covered: close with the plan, the PDF and a look further ahead.
            trigger = "plan_done"
            plan.ready = True
        answers = list(state.get("answers") or [])
        safety_answered = bool(state.get("safety_answered"))
        options = state.get("place_options") or {}
        followups = state.get("followups") or {}
        triaged = state.get("triage_question")
        tap_values: list[str] = []
        closed = list(state.get("closed") or [])
        for raw in state.get("taps") or []:
            try:
                tap = Tap.model_validate(raw)
            except ValidationError:
                continue
            if tap.kind == "emergency":
                safety_answered = True
                options = {o["value"]: o["label"] for o in (triaged or {}).get("options", [])}
                value = next((v for v in tap.picked if v in URGENCY_CODES), None)
                if tap.skipped or value is None:
                    answers.append("The safety question: skipped")
                    continue  # nothing new to search on
                if value == "U-0":
                    plan.danger = True  # every later search sends urgency=U-0
                    humans = _humans(state)
                    hotlines = await _danger_search(plan, _text(humans[-1]) if humans else "", triaged,
                                                    v2_calls, state.get("turn", 0), config)
                    drawn += hotlines
                    if hotlines:
                        hotline_turn = state.get("turn", 0)
                else:
                    for need in plan.needs:
                        if need.urgency == "U-X":
                            need.urgency = value  # type: ignore[assignment]
                answers.append(f"The safety question: {options.get(value, value)}")
                tap_values.append(value)
                continue
            question = followups.get(tap.question_id)
            if question is not None:
                closed.append(tap.question_id)
            if question is None or tap.skipped:
                continue
            picked = [v for v in tap.picked if v in {c["value"] for c in question["choices"]}]
            if not picked:
                continue
            plan = await _apply_picked(plan, question, picked, answers, options, v2_calls, state.get("turn", 0))
            tap_values += picked
        return {
            "care_plan": plan.model_dump(),
            "v2_calls": v2_calls,
            "actions": [],
            "taps": [],
            "answers": answers,
            "tap_values": tap_values,
            "trigger": trigger,
            "hotline_turn": hotline_turn,
            "messages": drawn,
            "safety_answered": safety_answered,
            "closed": closed,
            # A new run of the loop starts clean.
            "place_answer": False,
            "place_from_words": None,
            "place_declined_now": False,
            "judged": {},
            "reading_note": "",
            "read_pending": False,
            "scratch": [],
            "steps": 0,
            "searches": 0,
            "found": [],
            "presented": False,
        }

    def after_route(state: AgentState) -> str:
        if len(_humans(state)) > state.get("turn", 0):
            return "fan_out"
        trigger = state.get("trigger")
        plan = plan_of(state)
        if trigger == "plan_done":
            return "agent"
        if trigger == "next" and plan.focus is None:
            return "wrap_up"
        if trigger or state.get("tap_values"):
            # No new words: no ack, no triage. A need met near the person waits for a place.
            if place_gate(plan) and plan.focus not in (state.get("place_asked") or []):
                return "ask_place"
            return "agent"
        return END

    async def ask_place(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        plan = plan_of(state)
        return {"messages": await _ask_place(plan, config),
                "place_asked": [*(state.get("place_asked") or []), plan.focus or ""]}

    async def wrap_up(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        return {"messages": [await _say(WRAP_UP_MESSAGE, config)]}

    # ---- fan_out: ack, triage and agent at once ----

    async def fan_out(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        """Reset the turn, then read the message (System One, when there is one): its answers to
        open questions are applied like taps, and an answer to the place question sets the
        place in code. The branches start after: ack, triage, agent."""
        plan = plan_of(state)
        turn = len(_humans(state))
        calls = list(state.get("v2_calls") or [])
        out: dict[str, Any] = {"turn": turn, "questions": 0, "triage_question": None, "ack_text": "",
                               "widened_codes": [], "widened_steps": {}, "reading_note": ""}
        changed = False
        # Read now only when an answer on screen waits on it (the place card, a follow-up):
        # otherwise the agent step reads it, beside the ack.
        routing = _place_open(state, plan) or bool(_open_questions(state, plan))
        reading = await _read(state, plan, config) if routing else None
        out["read_pending"] = not routing and decider is not None
        if reading is not None:
            out["reading_note"] = reading.note
            if reading.answers:
                answers = list(state.get("answers") or [])
                followups = state.get("followups") or {}
                for qid, picked in reading.answers.items():
                    plan = await _apply_picked(plan, followups[qid], picked, answers,
                                               state.get("place_options") or {}, calls, turn, said=True)
                # The page closes these questions as it does a tap: they were answered.
                plan.answered = [*plan.answered, *(q for q in reading.answers if q not in plan.answered)]
                out.update(answers=answers, closed=[*(state.get("closed") or []), *reading.answers])
                changed = True
        place = await _place_from_words(state, plan, calls, config, reading)
        changed = place.pop("changed", False) or changed
        out.update(place)
        if changed:
            out["care_plan"] = plan.model_dump()
        if len(calls) != len(state.get("v2_calls") or []):
            out["v2_calls"] = calls
        return out

    #: The most words code reads as a town's name ("King County, WA") in an answer to the
    #: place question, when System One is off. Longer is a sentence: the model reads it.
    PLACE_WORDS = 4
    #: A ZIP code inside other words.
    ZIP_IN = re.compile(r"(?<!\d)(\d{5})(?:-\d{4})?(?!\d)")
    #: What the place card asks, as System One reads it.
    PLACE_ASKED = "Where should I look? A city, county or ZIP code."

    def _place_open(state: AgentState, plan: CarePlan) -> bool:
        """Code asked where the person is for the active need, and no answer set it yet."""
        return bool(plan.place is None and not plan.place_declined and not plan.danger and plan.focus
                    and plan.focus in (state.get("place_asked") or []))

    def _open_questions(state: AgentState, plan: CarePlan) -> list[dict[str, Any]]:
        closed = {*(state.get("closed") or []), *plan.answered}
        return [q for qid, q in (state.get("followups") or {}).items() if qid not in closed]

    async def _read(state: AgentState, plan: CarePlan, config: RunnableConfig) -> Reading | None:
        """System One reads the new message: the kind of place answer, the choice each open
        question got in words, and the case details. None when it is off, slow or failed."""
        if decider is None or limits is None:
            return None
        humans = _humans(state)
        words = _text(humans[-1])[:MAX_QUERY_CHARS].strip() if humans else ""
        if not words:
            return None
        asked = _open_questions(state, plan)
        request, questions = read_request(words, PLACE_ASKED if _place_open(state, plan) else None, asked)
        answers = await decider.decide("read", request, questions, config)
        return reading_of(answers, asked, limits) if answers is not None else None

    async def _place_from_words(state: AgentState, plan: CarePlan, calls: list[dict[str, Any]],
                                config: RunnableConfig, reading: Reading | None) -> dict[str, Any]:
        """An answer to code's place question, set in code when it names one place for sure.

        A ZIP code, or the exact name of one city or county, is not ambiguous: the model would
        only call find_place with it (LangSmith, 2026-11-28: one model step of five on
        "98119"). System One says what the words are; with it off, a rule of thumb does (a ZIP
        code or a few words, never an address). A place with more said ("98118, and I have 2
        kids") sets a ZIP code, and the agent reads the rest. "I'd rather not say" is the
        same as "Search without a place". Anything else (a street address, two King Counties,
        a sentence) is left to the model, as before.
        """
        if not _place_open(state, plan):
            return {}
        humans = _humans(state)
        words = " ".join(_text(humans[-1]).split())[:120] if humans else ""
        if not words:
            return {}
        kind = reading.place_kind if reading is not None else None
        if kind == "decline":
            plan.place_declined = True
            return {"place_declined_now": True, "place_answer": True, "changed": True}
        alone = True
        typed_zip = ZIP_IN.search(words)
        if reading is None:
            if looks_like_address(words) or len(words.split()) > PLACE_WORDS:
                return {}
        elif kind in ("zip_only", "place_and_more") and typed_zip:
            # "my zip is 98052", "98118, and I have 2 kids": the ZIP code is the place.
            alone, words = kind == "zip_only", typed_zip.group(1)
        elif kind != "place_only":
            return {}
        turn = len(humans)
        await _activity(config, "place", f"Looking up {words}…")
        found = await _find_place(words, calls, turn)
        options = {**(state.get("place_options") or {}), **{o["id"]: o for o in found}}
        pick = found[0] if len(found) == 1 and found[0]["type"] == "zip" else (
            _named(words, found, plan, await _home_states(calls, turn)))
        name = await _set_place(plan, pick["id"], options, calls, turn) if pick else None
        out: dict[str, Any] = {"place_options": options}
        if name:
            out.update(place_from_words=name, place_answer=alone, changed=True)
        return out

    async def ack(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        plan = plan_of(state)
        focus = plan.active_need
        # A short answer ("King County") says nothing of the help: name the need it is for.
        about = f"The help being looked for now: {focus.label}." if focus else None
        try:
            message = await model.ack(_text(_humans(state)[-1]), config, about)
        except Exception:  # noqa: BLE001 - a lost ack must never cost the turn
            return {}
        return {"messages": [message], "ack_text": str(message.content)}

    async def triage(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        """V2's emergency check on the person's own words: no urgency, clarify=never, limit=1.

        A caller urgency hides V2's emergency question, and the model's 2 to 6 words could
        hide the danger, so this is its own call. Its answer is read only for the emergency
        question, which is drawn the moment V2 answers, ahead of everything else.
        """
        if state.get("place_answer"):
            # The words were only a place, answering code's place question: V2 sends its
            # emergency question even for a ZIP code, so "Are you in danger?" would follow
            # "98119" (LangSmith, 2026-11-28). Their first words were checked already.
            return {}
        turn = len(_humans(state))
        words = _text(_humans(state)[-1])[:MAX_QUERY_CHARS]
        params = SearchParams(query=words, clarify="never", limit=CHECK_LIMIT)
        calls = list(state.get("v2_calls") or [])
        try:
            result = await v2.search(params)
        except V2Error as error:
            calls.append(V2Call(url=error.url, purpose="emergency_check", status=error.status,
                                query=params.query, turn=turn).model_dump())
            return {"v2_calls": calls}
        response = result.response
        calls.append(V2Call(url=result.url, purpose="emergency_check", query=params.query,
                            total=total_of(response), weak_match=response.weak_match,
                            turn=turn).model_dump())
        question = emergency_question_of(response)
        # Asked once: after an answer, V2 still sees every message, but its question (which it
        # sends again even for a ZIP code) is not drawn again. "Yes, I am in danger" stays U-0.
        if question is None or state.get("safety_answered"):
            return {"v2_calls": calls}
        payload = _safety_check(question, result.url)
        drawn = await _draw(ASK_EMERGENCY, payload.model_dump(), config)
        return {"v2_calls": calls, "triage_question": payload.model_dump(), "messages": drawn}

    # ---- agent: one model step ----

    def _notes(state: AgentState, plan: CarePlan) -> str:
        lines: list[str] = []
        if plan.needs:
            lines.append("Needs: " + "; ".join(
                f"{n.code} {n.label} ({n.urgency}{', a guess from the search' if n.origin == 'v2_inferred' else ''})"
                for n in plan.needs
            ))
        else:
            lines.append("Needs: none recorded yet")
        about = [c.label + (f": {c.value}" if c.value else "") for c in plan.characteristics]
        about += [f"{b.label} ({n.label})" for n in plan.needs for b in n.barriers]
        if about:
            lines.append("About the person: " + "; ".join(about))
        if plan.case_notes:
            lines.append("Case notes (never put these in a query): " + "; ".join(n.text for n in plan.case_notes))
        own = [n for n in plan.needs if n.origin != "v2_inferred" and n.code != UNKNOWN_NEED]
        if own:
            focus = plan.active_need
            waiting = [n.label for n in own if n.status == "waiting"]
            done = [n.label for n in own if n.status == "done"]
            lines.append(
                "One need at a time. "
                + (f"Active now: {focus.code} {focus.label} ({focus.urgency}"
                   f"{', met near the person: needs a place' if focus.needs_place else ''}). "
                   if focus else "No active need: every need is done. ")
                + (f"Waiting, in this order: {'; '.join(waiting)}. " if waiting else "")
                + (f"Done: {'; '.join(done)}." if done else "")
            )
            if focus and not waiting:
                lines.append("No need waits after this one: do not mention Next need.")
            if (focus and (focus.shown or focus.nearby or state.get("found")) and not plan.danger
                    and focus.code not in (state.get("refine_offered") or [])):
                around = sune_map(focus.code)
                named = lambda codes: "; ".join(f"{c} {need_label(c)}" for c in codes)  # noqa: E731
                lines.append(
                    f"SUNE around {focus.code} {focus.label}, for refine: next door: {named(around['next_door'])}. "
                    f"More general: {named(around['general'])}. Or a separate category from the catalogue. "
                    "A broadening Choice's value is that need's code: a tap adds the need in code.")
            if focus and focus.code in (state.get("refine_offered") or []):
                lines.append(f"Refining questions for {focus.label} were offered already: leave refine "
                             "out of present_plan.")
            if focus and not focus.needs_place and not plan.place:
                lines.append("This need is met by phone or online, so code shows no place card: do not "
                             "point the person to one or ask for their area.")
        if plan.place and plan.place.label:
            lines.append(f"Place: {plan.place.label}" + (f" ({', '.join(plan.place.region)})" if plan.place.region else ""))
        elif plan.place_declined:
            lines.append("Place: the person chose not to give one. Search without it; never ask again.")
        else:
            lines.append("Place: not known.")
        if state.get("place_from_words"):
            lines.append(f"Code set the place from the person's answer: {state['place_from_words']}.")
        if plan.focus and plan.focus in (state.get("place_asked") or []) and plan.place is None:
            lines.append("Code asked the person where they are. If their words name a place, "
                         "call find_place with those words.")
        options = state.get("place_options") or {}
        if options and plan.place is None:
            lines.append("Places found: " + "; ".join(f"{i}: {o['name']}" for i, o in options.items()))
        if state.get("trigger") == "plan_done":
            lines.append(
                "Every need now has services in the person's plan, or they moved past it. Close: call "
                "present_plan with no service_ids, one or two sentences saying the plan is ready and "
                "that the page can make it a PDF, and refine with 1 or 2 questions about longer-term "
                "help that fits what you know (age, disability, who is at home, the case notes): a "
                "broadening need code from the catalogue, or a question they answer in their own words.")
        elif state.get("trigger") == "next":
            lines.append("The person tapped Next need: start the active need now.")
        elif state.get("trigger") == "skip_place":
            lines.append("The person chose to search without a place: search the active need now.")
        if plan.danger and plan.place and DANGER_OFFER in (state.get("place_asked") or []):
            lines.append("The person gave their area after the hotlines: search the active need again "
                         "near them.")
        if plan.danger:
            lines.append("The person is in danger right now. Code sends urgency U-0 on every "
                         "search and shows the hotlines; on their tap it already searched the safety "
                         "need with U-0 and refreshed its list. Present it, unless a search would "
                         "find something it lacks.")
        # Where each one is, so the agent can keep a promise like "close to Seattle": with
        # only names it guesses from them, and on a later turn it guesses differently.
        found = [
            f"{c.id}: {c.name}, {where_text(c, plan.place)} (covers {', '.join(c.matched_needs) or 'search words'})"
            for n in plan.needs for c in n.candidates
        ]
        if found:
            seen: set[str] = set()
            unique = [line for line in found if not (line in seen or seen.add(line))]
            lines.append("Services found so far (id: name, where):\n" + "\n".join(unique[:30]))
        asked = [q["stem"] for q in (state.get("followups") or {}).values()]
        if asked:
            lines.append("Questions already asked: " + " | ".join(asked))
        if state.get("answers"):
            lines.append("What the person tapped: " + " | ".join(state["answers"]))
        if state.get("reading_note"):
            lines.append(state["reading_note"])
        if state.get("triage_question"):
            lines.append("Code showed the search service's safety question. Never ask about safety.")
        if state.get("ack_text"):
            lines.append(f"You already said this turn: {state['ack_text']}")
        if state.get("tap_values"):
            lines.append("This turn started from taps, not new words: refine the plan with them.")
        lines.append(
            f"Left this turn: {SEARCH_LIMIT - state.get('searches', 0)} searches, "
            f"{QUESTION_LIMIT - state.get('questions', 0)} questions, "
            f"{STEP_LIMIT - state.get('steps', 0)} steps."
        )
        return "\n".join(lines)

    async def agent(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        plan = plan_of(state)
        humans = _humans(state)
        transcript = [
            m
            for m in state.get("messages", [])
            if isinstance(m, HumanMessage)
            or (isinstance(m, AIMessage) and m.content and not m.tool_calls)
        ]
        scratch = list(state.get("scratch") or [])
        held = state.get("held_search")
        if not scratch and state.get("place_answer") and held and held.get("need") == plan.focus:
            # The search the model asked for before the place was known, run now that it is
            # (or now that the person said to search without one): no model step to choose it
            # again. Not counted as a step.
            call = {"name": SEARCH, "args": held.get("args") or {}, "id": f"held-{uuid.uuid4()}", "type": "tool_call"}
            return {"scratch": [AIMessage(content="", tool_calls=[call])], "held_search": None}
        read: dict[str, Any] = {}
        if state.get("read_pending") and not scratch:
            reading = await _read(state, plan, config)
            read = {"read_pending": False, "reading_note": reading.note if reading else ""}
            state = {**state, **read}  # type: ignore[assignment]
        prompt = [*transcript, HumanMessage(AGENT_NOTES.format(notes=_notes(state, plan))), *scratch]
        focus = plan.active_need
        await _activity(config, "thinking",
                        "Reading what you said…" if not scratch else
                        (f"Choosing the best for {focus.label.lower()}…" if focus else "Thinking…"),
                        need_code=plan.focus)
        message = await model.agent_step(
            AgentStep(
                messages=prompt,
                last_text=_text(humans[-1]) if humans else "",
                taps=list(state.get("tap_values") or []),
                step=state.get("steps", 0),
                trigger=_trigger_key(state, plan),
                focus=plan.focus,
            ),
            config,
        )
        return {"scratch": [*scratch, message], "steps": state.get("steps", 0) + 1, **read}

    def after_agent(state: AgentState) -> str:
        last = (state.get("scratch") or [None])[-1]
        return "tools" if isinstance(last, AIMessage) and last.tool_calls else "finish"

    # ---- tools: code runs what the model asked for ----

    def _query_for(plan: CarePlan, needs: list[PlanNeed], written: str | None) -> str:
        barriers = [
            CodeDetail(code=b.code, value=b.value, detail=b.detail) for n in needs for b in n.barriers
        ]
        characteristics = [
            CodeDetail(code=c.code, value=c.value, detail=c.detail) for c in plan.characteristics
        ]
        return build_query(
            written,
            fallback=" ".join(n.label for n in needs) or "help",
            extra_words=words_for(characteristics, barriers, plan.access_word),
            case_notes=[n.text for n in plan.case_notes],
        )

    async def _present(plan: CarePlan, ids: list[str] | None, found: list[str], calls: list[V2Call],
                       config: RunnableConfig, nearby: list[str] | None = None,
                       lead: str = "exact", turn: int = 0,
                       far: list[str] | None = None,
                       judged: dict[str, dict[str, Any]] | None = None) -> tuple[list[AnyMessage], list[str]]:
        """Draw the cards. Every service shown is one V2 sent: an id from nowhere is dropped.
        `nearby`: a second group, near the person and more general (after a widened search).
        `far`: filled with the ids left off for being far from the person's area."""
        known = {c.id for n in plan.needs for c in n.candidates}
        dropped = [i for i in [*(ids or []), *(nearby or [])] if i not in known]
        messages: list[AnyMessage] = []
        for need in plan.needs:
            if need.origin == "v2_inferred" and need.code != UNKNOWN_NEED:
                continue
            # One need at a time: the active need's cards, or the words-only group.
            if plan.focus and need.code != plan.focus:
                continue
            ranked_near: list[str] = []
            if ids is None:
                if need.code not in found:
                    continue
                # The newest results first, then what the list already held; judged by System
                # One, the ones that help, best first.
                order = [c.id for c in need.candidates][:MAX_SHOWN]
                ranked = _ranked(need, judged or {})
                if ranked is not None:
                    order, ranked_near = ranked
            else:
                pool = {c.id for c in need.candidates}
                order = list(dict.fromkeys(i for i in ids if i in pool))[:MAX_SHOWN]
            pool_ids = {c.id for c in need.candidates}
            near = [i for i in dict.fromkeys(nearby if nearby is not None else ranked_near)
                    if i in pool_ids and i not in order][:MAX_SHOWN]
            # One list per need, edited in place: no change, nothing new to draw.
            if (not order and not near) or (order == need.shown and near == need.nearby):
                continue
            need.shown, need.nearby = order, near
            need.lead = "nearby" if lead == "nearby" and near else "exact"  # type: ignore[assignment]
            fetched = await _details(plan, [*order, *near], turn)
            if fetched is not None:
                calls.append(fetched)
            by_id = {c.id: c for c in need.candidates}
            centre = _centre(plan)
            order, near = rank_by_area(order, by_id, areas, centre), rank_by_area(near, by_id, areas, centre)
            # The person's area, held in code: near first, far ones off the list.
            order, left = keep_near(order, by_id, plan.place)
            if far is not None:
                far += [i for i in left if i not in far]
            need.shown, need.nearby = order, near
            resources = [by_id[i] for i in [*order, *near]]
            call = next((c for c in reversed(calls) if c.url == need.v2_url), None)
            total = call.total if call else None
            args = ShowResourcesArgs(
                need_code=need.code, need_label=need.label, urgency=need.urgency,
                urgency_label=label_of(need.urgency), query=need.query, v2_url=need.v2_url,
                total=total, weak_match=bool(call and call.weak_match), resources=resources,
                ui=resource_carousel(
                    need.code, need.label, need.urgency, label_of(need.urgency), need.query,
                    total, resources, call.needs if call else [],
                ),
            )
            messages += await _draw(SHOW_RESOURCES, args.model_dump(), config)
        return messages, dropped

    async def _followups(program: str, left: int, followups: dict[str, Any], place_options: dict[str, Any],
                         config: RunnableConfig, purpose: str = "clarify",
                         need_code: str | None = None) -> tuple[list[AnyMessage], int, str]:
        """Check the model's questions against the library and the rules, keep each in
        `followups` (a tap names it), and draw them without blocking. One path for both kinds:
        `clarify` (asked now, before or while searching) and `refine` (after the list, in the
        "We may be able to find better help" card). Returns the card, how many questions it holds,
        and the tool result."""
        try:
            parsed = parse(program, max_questions=left)
        except FollowUpError as error:
            return [], 0, f"dropped, nothing was shown: {error}"
        # Code asks for the place itself, and a question is asked once a conversation.
        asked = {_norm(q["stem"]) for q in followups.values()}
        # A question whose answers are places find_place returned is the way to pick one:
        # it stays, whatever its words.
        picks = lambda q: bool(q.choices) and all(c.value in place_options for c in q.choices)  # noqa: E731
        kept = [q for q in parsed.questions
                if (picks(q) or not PLACE_QUESTION.search(q.stem)) and _norm(q.stem) not in asked]
        if not kept:
            return [], 0, ("dropped, nothing was shown: code asks for the place itself, "
                        "and a question already asked is never asked again")
        dropped = len(parsed.questions) - len(kept)
        for question in kept:
            # A question to pick several from, or one that offers more needs, can fit none of
            # them: the person needs a way to say so, or it stays open (LangSmith, 2026-11-28).
            offers_needs = bool(question.choices) and all(is_need(c.value) for c in question.choices)
            if (question.multi or offers_needs) and question.choices and not any(
                    c.value == NONE_OF_THESE for c in question.choices):
                question.choices.append(OpenChoice(label="None of these", value=NONE_OF_THESE))
        parsed.questions = kept
        drawn: list[FollowUpQuestion] = []
        for question in kept:
            item = FollowUpQuestion(
                id=f"fq-{len(followups) + 1}", stem=question.stem, multi=question.multi, purpose=purpose,
                choices=[FollowUpChoice(label=c.label, value=c.value) for c in question.choices],
            )
            followups[item.id] = item.model_dump()
            drawn.append(item)
        args = ShowFollowupsArgs(questions=drawn, ui=write_program(parsed), purpose=purpose, need_code=need_code)
        return (await _draw(SHOW_FOLLOWUPS, args.model_dump(), config), len(drawn),
                "shown: " + ", ".join(q.id for q in drawn) + ". The answers come back on a later turn."
                + (f" {dropped} dropped: about the place, or asked before." if dropped else ""))

    def _services_text(plan: CarePlan, codes: list[str], total: int | None, weak: bool,
                       judged: dict[str, dict[str, Any]] | None = None) -> str:
        """What the model reads back: one entry per service, with its locations when it has
        several, so it can ask which one is easiest to get to. Judged by System One: each
        says its fit, best first."""
        judged = judged or {}
        services: dict[str, dict[str, Any]] = {}
        for code in codes:
            need = plan.need(code)
            for c in need.candidates if need else []:
                key = c.service_key or c.id
                entry = services.get(key)
                place = c.location_name or c.address or ("virtual" if c.virtual else None)
                if entry is None:
                    services[key] = {
                        "id": c.id, "name": c.name, "organization": c.organization,
                        "covers": c.matched_needs, "about": (c.description or "")[:160],
                        **({"virtual": True} if c.virtual else {}),
                        **({"found": c.found_by} if c.found_by else {}),
                        **({"serves_area": c.serves_area} if c.serves_area is not None else {}),
                        **({"fit": Fit(**judged[c.id]).word} if c.id in judged else {}),
                        **({"excluded": True} if judged.get(c.id, {}).get("excluded") else {}),
                        "_locations": [{"id": c.id, "place": place, "miles": c.distance_miles}],
                    }
                else:
                    entry["_locations"].append({"id": c.id, "place": place, "miles": c.distance_miles})
        out = []
        entries = list(services.values())
        if judged:
            def rank(entry: dict[str, Any]) -> tuple[int, float]:
                fit = judged.get(entry["id"])
                return (1, 0.0) if fit is None or fit["excluded"] else (0, -fit["score"])
            entries.sort(key=rank)
        for entry in entries[:12]:
            locations = entry.pop("_locations")
            if len(locations) > 1:
                entry["locations"] = [{k: v for k, v in loc.items() if v is not None} for loc in locations]
            out.append(entry)
        return json.dumps({"total": total, "weak_match": weak, "services": out})

    # ---- System One: how well each service meets the active need ----

    def _ranked(need: PlanNeed, judged: dict[str, dict[str, Any]]) -> tuple[list[str], list[str]] | None:
        """The need's list in System One's order: the services that help, best first, none
        that serve only a group the person is not in. Exact matches, then (after a widened
        search) the nearby, more general ones. None when nothing judged helps."""
        fits = {c.id: Fit(**judged[c.id]) for c in need.candidates if c.id in judged}
        keep = sorted((c for c in need.candidates
                       if c.id in fits and fits[c.id].level >= 1 and not fits[c.id].excluded),
                      key=lambda c: -fits[c.id].score)
        if not keep:
            return None
        return ([c.id for c in keep if c.found_by != "need"][:MAX_SHOWN],
                [c.id for c in keep if c.found_by == "need"][:MAX_SHOWN])

    def _verdict(need: PlanNeed | None, judged: dict[str, dict[str, Any]]) -> str | None:
        fits = [Fit(**judged[c.id]) for c in (need.candidates if need else []) if c.id in judged]
        return list_fit(fits) if fits else None

    def _need_text(need: PlanNeed) -> str:
        """The need, as the fit question reads it: its SUNE name and meaning, and the words
        searched (they name the help: "home delivered meals")."""
        meaning = (sune_needs().get(need.code) or {}).get("description") or ""
        return " ".join(p for p in (f"{need.label}.", meaning, f"Searched for: {need.query}." if need.query else "") if p)

    def _person_text(plan: CarePlan) -> str:
        """Who the person is, as far as the case says: what a service's eligibility checks."""
        parts = [c.label + (f": {c.value}" if c.value else "") for c in plan.characteristics if not c.sensitive]
        if plan.stance_relationship and plan.stance_relationship.code not in ("S-REL-SELF", "S-REL-UNKNOWN"):
            parts.append(f"Asking for someone else: {label_of(plan.stance_relationship.code)}")
        parts += [n.text for n in plan.case_notes]
        return "; ".join(parts)

    def _who(c: Any) -> str:
        """Who a service says it serves: its ages, and its eligibility once fetched."""
        ages = ""
        if c.minimum_age is not None or c.maximum_age is not None:
            ages = f"Ages {c.minimum_age:g} and up" if c.maximum_age is None else (
                f"Ages {c.minimum_age or 0:g} to {c.maximum_age:g}")
        eligibility = (c.details.eligibility if c.details else None) or ""
        return " ".join(p for p in (ages, eligibility[:200]) if p)

    async def _judge(plan: CarePlan, code: str, judged: dict[str, dict[str, Any]], config: RunnableConfig) -> bool:
        """System One's fit for the need's services not judged yet in this run: what each
        offers (without the person), and, at the same time, whether it serves only a group the
        person is not in. False when it could not judge: the agent model judges, as before."""
        need = plan.need(code)
        if decider is None or limits is None or need is None:
            return False
        todo = [c for c in need.candidates if c.id not in judged and c.id not in plan.dismissed][:FIT_LIMIT]
        if not todo:
            return True
        services = [Service(id=c.id, name=c.name, does=c.description or "", who=_who(c)) for c in todo]
        await _activity(config, "thinking", f"Checking which fit {need.label.lower()}…", need_code=code)
        requests = fit_requests(_need_text(need), _person_text(plan), services)
        answers = await asyncio.gather(*(decider.decide(name, s, q, config) for name, s, q in requests))
        if answers[0] is None:
            return False
        fits = fits_of(services, answers[0], answers[1] if len(answers) > 1 else None, limits)
        judged.update({i: {"level": f.level, "score": round(f.score, 3), "excluded": f.excluded} for i, f in fits.items()})
        return bool(fits)

    async def _judge_and_widen(plan: CarePlan, code: str, judged: dict[str, dict[str, Any]], calls: list[V2Call],
                               turn: int, config: RunnableConfig, widened_codes: list[str],
                               widened_steps: dict[str, list[str]], may_widen: bool) -> tuple[str, int]:
        """Judge the results; when none help, widen both ways at once (as for the model's own
        fit=none) and judge what that found, with no model step in between. Returns the note
        for the model, and how many searches the widening took."""
        if not await _judge(plan, code, judged, config):
            return "", 0
        need = plan.need(code)
        label = need.label if need else label_of(code)
        verdict = _verdict(need, judged)
        searched, steps = 0, []
        if verdict == "none" and may_widen and code not in widened_codes:
            steps = await _widen_judged(plan, code, calls, turn, config)
            widened_codes.append(code)
            widened_steps[code] = steps
            searched = len(steps)
            if steps:
                await _judge(plan, code, judged, config)
                verdict = _verdict(plan.need(code), judged)
        note = (f" Code checked each service against {label}: fit is good (does it), partial (could help "
                "with part, or refer the person on) or none; excluded: it serves only a group the person "
                f"is not in. Overall: {verdict}.")
        if steps:
            note += (f" None helped at first, so code widened the search ({'; '.join(steps)}): found=area is "
                     "the right help farther away, found=need is nearer and more general.")
        if verdict == "none":
            note += (" None help, even searching wider: say so plainly, offer what came back only as a "
                     "place that may refer them on, and suggest calling 211.")
        else:
            note += (" Leave service_ids, nearby_ids and fit out to list them in code's order, best first; "
                     "send them only to change it.")
        return note, searched

    async def tools(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        plan = plan_of(state)
        #: The need that was active when this message came: a need the person brings up
        #: later in the conversation may take its place, one from the same message may not.
        focus_before = plan.focus if any(n.turn < state.get("turn", 0) for n in plan.needs) else None
        turn = state.get("turn", 0)
        scratch = list(state.get("scratch") or [])
        calls_asked = scratch[-1].tool_calls if scratch else []
        results: dict[str, str] = {}
        page: list[AnyMessage] = []
        v2_calls = [V2Call.model_validate(c) for c in state.get("v2_calls") or []]
        found = list(state.get("found") or [])
        searches = state.get("searches", 0)
        questions = state.get("questions", 0)
        followups = dict(state.get("followups") or {})
        triaged = state.get("triage_question")
        hotline_turn = state.get("hotline_turn", -1)
        presented = False
        judged = dict(state.get("judged") or {})
        widened_codes = list(state.get("widened_codes") or [])
        widened_steps: dict[str, list[str]] = dict(state.get("widened_steps") or {})
        #: A question drawn under the need in this run (follow-ups or the place card): an earlier
        #: step's ask_followups counts, since its card is still open while the model works on.
        asked_now = any(c["name"] == ASK for m in scratch[:-1] if isinstance(m, AIMessage) for c in m.tool_calls)

        def named(*names: str):
            return [c for c in calls_asked if c["name"] in names]

        # 1. The case first, so the searches use it.
        for call in named(CASE_TOOL_NAME):
            try:
                # The place comes from find_place and set_place, never from the case.
                update = sanitize(CarePlanUpdate.model_validate(call["args"])).model_copy(update={"place": None})
            except ValidationError as error:
                results[call["id"]] = f"error: {error.errors()[:3]}"
                continue
            before = len(plan.signals)
            plan = refocus(apply_update(plan, update, turn))
            for signal in plan.signals[before:]:
                if signal.kind == "reassessed":
                    await _activity(config, "reassessed", f"Changed my read: {'; '.join(signal.steps)}",
                                    need_code=signal.need_code)
            results[call["id"]] = "recorded. Needs: " + (", ".join(
                f"{n.code} ({n.urgency}, {n.status})" for n in plan.needs if n.origin != "v2_inferred")
                or "none") + (f". Active: {plan.focus}" if plan.focus else "")

        # 1b. The place, before the searches that use it.
        place_options = dict(state.get("place_options") or {})
        place_asked = list(state.get("place_asked") or [])
        place_calls: list[dict[str, Any]] = []
        looked_up = False
        for call in named(FIND_PLACE):
            try:
                words = FindPlaceArgs.model_validate(call["args"]).words.strip()[:120]
            except ValidationError as error:
                results[call["id"]] = f"error: {error.errors()[:3]}"
                continue
            await _activity(config, "place", f"Looking up {words}…")
            found_places = await _find_place(words, place_calls, turn)
            place_options.update({o["id"]: o for o in found_places})
            if len(found_places) == 1 and found_places[0]["type"] == "zip":
                # A ZIP code typed on its own is not ambiguous: set it now.
                name = await _set_place(plan, found_places[0]["id"], place_options, place_calls, turn)
                results[call["id"]] = f"set: {name}" if name else "nothing found for that ZIP code"
                continue
            town = _named(words, found_places, plan, await _home_states(place_calls, turn))
            if town is not None:
                # The words name one city or county exactly: not ambiguous either.
                name = await _set_place(plan, town["id"], place_options, place_calls, turn)
                if name:
                    results[call["id"]] = f"set: {name}"
                    continue
            looked_up = looked_up or bool(found_places)
            results[call["id"]] = (
                "found: " + json.dumps([{"id": o["id"], "name": o["name"]} for o in found_places])
                + ". Call set_place with the one the person meant. If more than one could fit, "
                "ask with ask_followups, each Choice's value the id."
                if found_places else
                "nothing found. Ask for a county or a ZIP code in your message."
            )
        for call in named(SET_PLACE):
            try:
                place_id = SetPlaceArgs.model_validate(call["args"]).id.strip()
            except ValidationError as error:
                results[call["id"]] = f"error: {error.errors()[:3]}"
                continue
            name = await _set_place(plan, place_id, place_options, place_calls, turn)
            results[call["id"]] = f"set: {name}" if name else "not set: use an id find_place returned"
            if name:
                looked_up = False
        v2_calls += [V2Call.model_validate(c) for c in place_calls]

        # 2. Searches, in parallel. One need at a time: every search is for the active need.
        jobs: list[tuple[dict[str, Any], list[str], SearchParams]] = []
        held_search = state.get("held_search")
        where = _where(plan)
        ask_for_place = False
        for call in named(SEARCH):
            if searches >= SEARCH_LIMIT:
                results[call["id"]] = f"not run: the limit of {SEARCH_LIMIT} searches this turn is reached"
                continue
            try:
                args = SearchArgs.model_validate(call["args"])
            except ValidationError as error:
                results[call["id"]] = f"error: {error.errors()[:3]}"
                continue
            codes = list(dict.fromkeys(c for c in args.needs if is_need(c) and c != UNKNOWN_NEED))
            for code in codes:
                need = plan.need(code)
                if need is None:
                    plan.needs.append(PlanNeed(code=code, label=need_label(code), urgency=args.urgency, turn=turn))
                elif need.origin == "v2_inferred":
                    need.origin = "model"
            refocus(plan)
            note = ""
            if plan.focus and codes and plan.focus not in codes:
                asked = next((n for n in (plan.need(c) for c in codes)
                              if n and n.turn == turn and n.status == "waiting"), None)
                if focus_before and asked is not None:
                    # The person brought up a new need: it is what they want now.
                    switch_focus(plan, asked.code)
                    note = f" {asked.label} is the active need now; {need_label(focus_before)} waits."
                else:
                    results[call["id"]] = (
                        f"not run: one need at a time. The active need is {plan.focus}; the "
                        "person taps Next need for the others. Search for the active need."
                    )
                    continue
            if plan.focus:
                if codes != [plan.focus] and not note:
                    note = f" Searched for the active need only ({plan.focus}); the others wait their turn."
                codes = [plan.focus]
            if looked_up:
                results[call["id"]] = "not run: set the place first (set_place), then search."
                continue
            if place_gate(plan):
                ask_for_place = True
                held_search = {"need": plan.focus, "args": call["args"]}
                results[call["id"]] = (
                    "not run: this need is met near the person and the place is not known. "
                    + ("Code is asking them where they are now." if plan.focus not in place_asked else
                       "Ask in your message for a county or ZIP code, or offer to search without one.")
                )
                continue
            needs = [n for n in (plan.need(c) for c in codes) if n is not None]
            # The need's own urgency: one urgency per call, and the case holds it.
            wanted = needs[0].urgency if plan.focus and needs else args.urgency
            urgency = "U-0" if plan.danger else (None if wanted == "U-X" else wanted)
            params = SearchParams(
                query=_query_for(plan, needs, args.query), needs=tuple(codes),
                passed_needs=tuple(plan.passed_needs), urgency=urgency,  # type: ignore[arg-type]
                clarify="never", limit=settings.result_limit, **where,
            )
            searches += 1
            jobs.append((call, codes, params))

        if held_search and any(held_search.get("need") in codes for _, codes, _ in jobs):
            held_search = None  # searched now, with the place: nothing waits
        # 2a. A place that came after the list: the active need was searched without one, so
        #     code searches it again near the person. Picking near ones from the old, statewide
        #     list was left to the model, and the next turn it picked far ones again (LangSmith,
        #     2026-11-27: "you took away the geographic filter").
        researched: str | None = None
        again_for = plan.active_need
        if (again_for is not None and where and again_for.v2_url and not searched_near(again_for.v2_url)
                and not looked_up and not plan.danger and searches < SEARCH_LIMIT
                and not any(again_for.code in codes for _, codes, _ in jobs)):
            again = params_from_url(again_for.v2_url).model_copy(update={**where, "page": None})
            note = ""
            jobs.append(({"id": RESEARCH_ID, "name": SEARCH, "args": {}}, [again_for.code], again))
            searches += 1
            researched = (plan.place.label if plan.place else None) or "the person's area"

        for _, codes, p in jobs:
            need = plan.need(codes[0]) if codes else None
            near = f" near {plan.place.label}" if plan.place and plan.place.label and (p.region or p.coords) else ""
            await _activity(config, "searching", f"Searching for “{p.query or (need.label if need else 'help')}”{near}",
                            need_code=codes[0] if codes else None, scope="place" if near else "anywhere")

        async def send(params: SearchParams):
            try:
                return await v2.search(params)
            except V2Error as error:
                return error

        for (call, codes, params), result in zip(jobs, await asyncio.gather(*(send(p) for _, _, p in jobs))):
            if isinstance(result, V2Error):
                v2_calls.append(V2Call(url=result.url, purpose="search", status=result.status,
                                       urgency=params.urgency, needs=codes, query=params.query, turn=turn))
                results[call["id"]] = f"error: the search service answered {result.status}"
                continue
            response = result.response
            v2_calls.append(V2Call(url=result.url, purpose="search", urgency=params.urgency,
                                   needs=codes, query=params.query, total=total_of(response),
                                   weak_match=response.weak_match, turn=turn))
            # Nothing for the need: widen in code, the area first, then the need, and keep
            # the outcome as a signal either way.
            widened_here = False
            if len(codes) == 1 and codes[0] != UNKNOWN_NEED and not covers(response, codes[0]):
                result, response, note = await _widen(plan, codes[0], params, result, response, v2_calls, turn, note, config)
                widened_here = True
            filed = codes
            if not codes:
                # Words only: show V2's guesses as badges, and the hits in one group.
                for guess in response.intent.needs:
                    if guess.state == "use" and plan.need(guess.value) is None:
                        plan.needs.append(PlanNeed(
                            code=guess.value, label=label_of(guess.value), origin="v2_inferred",
                            turn=turn, intent=IntentEcho(source=guess.source, state=guess.state,
                                                         confidence=guess.confidence)))
                filed = []
                if response.hits:
                    if plan.need(UNKNOWN_NEED) is None:
                        plan.needs.append(PlanNeed(code=UNKNOWN_NEED, label=label_of(UNKNOWN_NEED),
                                                   origin="v2_inferred", turn=turn))
                    filed = [UNKNOWN_NEED]
            else:
                plan.needs = [n for n in plan.needs if n.code != UNKNOWN_NEED]
            if not widened_here:
                file_results(plan, filed, response, result.url, params.query)
            found += [c for c in filed if c not in found]
            # System One judges what came back for the active need, and widens when none help
            # (not again after code's own widening): the model gets the verdict, not the chore.
            if plan.focus and plan.focus in filed and not plan.danger:
                judged_note, searched = await _judge_and_widen(
                    plan, plan.focus, judged, v2_calls, turn, config, widened_codes, widened_steps,
                    may_widen=not widened_here and searches < SEARCH_LIMIT)
                searches += searched
                note += judged_note
            results[call["id"]] = _services_text(plan, filed, total_of(response), response.weak_match, judged) + note

            # V2's emergency question, from any answer: never suppressed, drawn once a turn.
            question = emergency_question_of(response)
            if question is None:
                continue
            payload = _safety_check(question, result.url)
            if plan.danger and not payload.options and hotline_turn != turn:
                page += await _draw(SHOW_EMERGENCY, _hotline_card(payload, triaged).model_dump(), config)
                hotline_turn = turn
            elif not plan.danger and payload.options and triaged is None and not state.get("safety_answered"):
                page += await _draw(ASK_EMERGENCY, payload.model_dump(), config)
                triaged = payload.model_dump()

        # The model hears what the search found again with the call that set the place, or
        # with present_plan when it presented in the same step (it is sent back to pick again).
        research_note = ""
        if researched and RESEARCH_ID in results and again_for is not None:
            research_note = (f"The place is new, so code searched {again_for.label} again near {researched}: "
                             + results.pop(RESEARCH_ID))
            target = next((c for c in calls_asked if c["name"] in (FIND_PLACE, SET_PLACE)), None) or next(
                (c for c in calls_asked if c["name"] != PRESENT), None)
            if target is not None:
                results[target["id"]] = f"{results.get(target['id'], 'done')}. {research_note}"
                research_note = "see the new results above."

        # 2b. "Where should I look?": once per need, drawn by code. It ends the turn.
        if ask_for_place and plan.focus not in place_asked:
            page += await _ask_place(plan, config)
            place_asked.append(plan.focus or "")
            presented = True
            asked_now = True

        # 3. Follow-up questions: checked against the library, then drawn without blocking.
        for call in named(ASK):
            left = QUESTION_LIMIT - questions
            if left <= 0:
                results[call["id"]] = f"not shown: the limit of {QUESTION_LIMIT} questions this turn is reached"
                continue
            try:
                program = AskArgs.model_validate(call["args"]).program
            except ValidationError as error:
                results[call["id"]] = f"dropped, nothing was shown: {error.errors()[:2]}"
                continue
            drawn, shown, results[call["id"]] = await _followups(program, left, followups, place_options, config)
            page += drawn
            questions += shown
            asked_now = asked_now or bool(shown)

        # 4. Present: the cards, then the model's sentences. This ends the turn, unless the
        #    model found none that help: then code widens once and it judges again.
        refine_offered = list(state.get("refine_offered") or [])

        def prior_steps(plan: CarePlan, code: str) -> list[str]:
            return next((s.steps for s in reversed(plan.signals) if s.need_code == code and s.kind != "reassessed"), [])

        for call in named(PRESENT)[:1]:
            try:
                args = PresentArgs.model_validate(call["args"])
            except ValidationError as error:
                results[call["id"]] = f"error: {error.errors()[:3]}"
                continue
            if researched:
                # Its ids came from the list searched without the place: pick again from the new one.
                results[call["id"]] = (f"not presented: {research_note} Call present_plan again, "
                                       "service_ids from these results, nearest to the person first.")
                continue
            focus = plan.active_need
            # Fit left out after System One judged the list: its verdict.
            fit = args.fit
            if "fit" not in (call.get("args") or {}) and focus is not None:
                fit = _verdict(focus, judged) or fit
            if (fit == "none" and focus is not None and focus.code not in widened_codes
                    and searches < SEARCH_LIMIT and not plan.danger):
                # None help: widen once, and judge again. The turn goes on.
                steps = await _widen_judged(plan, focus.code, v2_calls, turn, config)
                widened_codes.append(focus.code)
                widened_steps[focus.code] = steps
                searches += len(steps)
                if steps:
                    found += [focus.code] if focus.code not in found else []
                    results[call["id"]] = (
                        f"not presented: you found none that help, so code widened the search ({'; '.join(steps)}). "
                        "New results, newest first: " + _services_text(plan, [focus.code], None, False, judged)
                        + " Judge them the same way, then call present_plan again with fit."
                    )
                    continue
            if focus is not None:
                if fit == "none":
                    record_signal(plan, SearchSignal(
                        kind="service_gap", need_code=focus.code, need_label=focus.label,
                        place=plan.place.label if plan.place else None,
                        steps=widened_steps.get(focus.code) or prior_steps(plan, focus.code),
                        query=focus.query, url=focus.v2_url, judged_by="agent", turn=turn))
                    await _activity(config, "gap", "None of these help. Flagged as a possible service gap.",
                                    need_code=focus.code)
                elif focus.code in widened_codes:
                    record_signal(plan, SearchSignal(
                        kind="widened", need_code=focus.code, need_label=focus.label,
                        place=plan.place.label if plan.place else None,
                        steps=widened_steps.get(focus.code) or prior_steps(plan, focus.code),
                        query=focus.query, url=focus.v2_url, judged_by="agent", turn=turn))
            far: list[str] = []
            cards, dropped = await _present(plan, args.service_ids, found, v2_calls, config, args.nearby_ids, args.lead,
                                            turn, far, judged)
            page += cards
            page.append(await _say(_safe_message(args.message, FALLBACK_MESSAGE), config))
            if place_gate(plan) and plan.focus not in place_asked:
                # The model presented without trying a search (it asked a follow-up instead),
                # so the place gate never fired: ask where now, or nobody ever does.
                page += await _ask_place(plan, config)
                place_asked.append(plan.focus or "")
                asked_now = True
            elif plan.danger and plan.place is None and not plan.place_declined and DANGER_OFFER not in place_asked:
                # In danger: the list came first. Now offer the place, to find what is closest.
                page += await _ask_place(plan, config, optional=True)
                place_asked.append(DANGER_OFFER)
            refined = ""
            exploring = state.get("trigger") == "plan_done"
            listed = focus and (focus.shown or focus.nearby) and focus.code not in refine_offered
            if args.refine and asked_now and not plan.danger and listed:
                # One question at a time: the person has a question open under the need now. A
                # corner card beside it leaves them unsure which to answer first. The refining
                # questions wait for a later list of this need (not counted as offered).
                refined = "; refine questions not shown: the person has a question open now. Offer them on the next list"
            elif args.refine and not plan.danger and (exploring or listed):
                # After a list, once per need ("We may be able to find better help"), or once the
                # plan is done, longer-term help. Never in danger. The page holds them in a
                # corner card; nothing waits on them.
                drawn, shown, note = await _followups(
                    args.refine, REFINE_LIMIT, followups, place_options, config,
                    purpose="explore" if exploring else "refine",
                    need_code=None if exploring else focus.code)
                page += drawn
                if shown and not exploring:
                    refine_offered.append(focus.code)
                refined = f"; refine questions {note}"
            presented = True
            results[call["id"]] = ("presented" + (f"; not from a search, so not shown: {dropped}" if dropped else "")
                                   + (f"; far from {plan.place.label if plan.place else 'the area'}, so not shown: {far}"
                                      if far else "")
                                   + refined)

        for call in calls_asked:
            scratch.append(ToolMessage(
                content=results.get(call["id"], f"unknown tool {call['name']}"),
                tool_call_id=call["id"],
            ))
        return {
            "care_plan": plan.model_dump(),
            "v2_calls": [c.model_dump() for c in v2_calls],
            "place_options": place_options,
            "place_asked": place_asked,
            "scratch": scratch,
            "searches": searches,
            "questions": questions,
            "followups": followups,
            "held_search": held_search,
            "triage_question": triaged,
            "hotline_turn": hotline_turn,
            "found": found,
            "presented": presented,
            "widened_codes": widened_codes,
            "widened_steps": widened_steps,
            "judged": judged,
            "refine_offered": refine_offered,
            "messages": page,
        }

    def after_tools(state: AgentState) -> str:
        if state.get("presented"):
            return END
        if state.get("steps", 0) >= STEP_LIMIT:
            return "finish"
        return "agent"

    async def finish(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        """A limit was reached, or the model stopped calling tools: present what was found."""
        plan = plan_of(state)
        found = list(state.get("found") or [])
        calls = [V2Call.model_validate(c) for c in state.get("v2_calls") or []]
        cards, _ = await _present(plan, None, found, calls, config, turn=state.get("turn", 0),
                                  judged=state.get("judged"))
        text = FALLBACK_MESSAGE if cards or found else NOTHING_MESSAGE
        return {"messages": [*cards, await _say(text, config)], "presented": True,
                "care_plan": plan.model_dump(), "v2_calls": [c.model_dump() for c in calls]}

    builder = StateGraph(AgentState, output_schema=SharedOutput)
    builder.add_node("route", route)
    builder.add_node("fan_out", fan_out)
    builder.add_node("ack", ack)
    builder.add_node("triage", triage)
    builder.add_node("agent", agent)
    builder.add_node("tools", tools)
    builder.add_node("finish", finish)
    builder.add_node("ask_place", ask_place)
    builder.add_node("wrap_up", wrap_up)
    builder.add_edge(START, "route")
    builder.add_conditional_edges("route", after_route, {
        "fan_out": "fan_out", "agent": "agent", "ask_place": "ask_place", "wrap_up": "wrap_up", END: END,
    })
    builder.add_edge("ask_place", END)
    builder.add_edge("wrap_up", END)
    builder.add_edge("fan_out", "ack")
    builder.add_edge("fan_out", "triage")
    builder.add_edge("fan_out", "agent")
    builder.add_edge("ack", END)
    builder.add_edge("triage", END)
    builder.add_conditional_edges("agent", after_agent, {"tools": "tools", "finish": "finish"})
    builder.add_conditional_edges("tools", after_tools, {"agent": "agent", "finish": "finish", END: END})
    builder.add_edge("finish", END)
    return builder.compile(checkpointer=checkpointer or MemorySaver())
