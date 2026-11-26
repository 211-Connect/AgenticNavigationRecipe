"""The care plan agent: one LangGraph graph, five steps.

    read -> search -> (ask) -> present
              ^---------'

* read     the model fills the care plan (structured output), and writes one query per
           urgency level.
* search   one V2 call per urgency level, in parallel, plus one call with the person's own
           words that is read only for the emergency question.
* ask      a LangGraph interrupt with V2's question. A tapped option is applied as it is,
           with no model call. Typed text goes back to read.
* present  draws the cards (UI tool calls) and writes one or two sentences.
* apply_actions  add / dismiss / remove from a card: no model call, no V2 call.

V2 picks the questions; the agent relays them and writes the answers back into the URL.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from typing import Annotated, Any, TypedDict

from langchain_core.callbacks.manager import adispatch_custom_event
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.types import interrupt

from sune import (
    UNKNOWN_NEED,
    CarePlan,
    CodeDetail,
    IntentEcho,
    PlanNeed,
    V2Call,
    build_query,
    label_of,
    sanitize,
    words_for,
)
from v2_client import (
    Question,
    SearchParams,
    SearchResponse,
    V2Client,
    V2Error,
    answer_changes,
    canonical_type,
    emergency_question_of,
    hotlines_of,
    placement_of,
    total_of,
    visible_options,
)

from .contract import (
    SHOW_EMERGENCY,
    SHOW_RESOURCES,
    Action,
    Hotline,
    QuestionAnswer,
    QuestionOption,
    QuestionPayload,
    ShowEmergencyArgs,
    ShowResourcesArgs,
)
from .models import PlanModel
from .openui import resource_carousel
from .plan_ops import (
    apply_action,
    apply_answer,
    apply_update,
    file_results,
    most_urgent,
    sendable_needs,
    urgency_groups,
)
from .settings import Settings

CHECK_LIMIT = 1
MAX_QUERY_CHARS = 500


class AgentState(TypedDict, total=False):
    messages: Annotated[list[AnyMessage], add_messages]
    #: Shared with the page (see contract.SharedState).
    care_plan: dict[str, Any]
    actions: list[dict[str, Any]]
    v2_calls: list[dict[str, Any]]
    mode: str
    #: Agent bookkeeping.
    turn: int
    checked_turn: int
    queries: dict[str, str]
    asked: list[str]
    questions_asked: int
    pending_question: dict[str, Any] | None
    emergency_card: dict[str, Any] | None
    to_present: list[str]
    replied_turn: int
    search_error: str | None


class SharedOutput(TypedDict, total=False):
    """What leaves the graph: STATE_SNAPSHOT carries these keys and no bookkeeping."""

    messages: Annotated[list[AnyMessage], add_messages]
    care_plan: dict[str, Any]
    actions: list[dict[str, Any]]
    v2_calls: list[dict[str, Any]]
    mode: str


def _humans(state: AgentState) -> list[HumanMessage]:
    return [m for m in state.get("messages", []) if isinstance(m, HumanMessage)]


def _text(message: AnyMessage) -> str:
    content = message.content
    if isinstance(content, str):
        return content
    return " ".join(p.get("text", "") for p in content if isinstance(p, dict))


def _question_payload(question: Question, url: str | None) -> QuestionPayload:
    kind = canonical_type(question.type)
    return QuestionPayload(
        kind="emergency" if kind == "emergency" else "question",
        id=question.id,
        type=kind,
        placement=placement_of(question),
        stem=question.stem,
        options=[
            QuestionOption(
                label=o.label,
                value=o.value,
                parameter=o.parameter,
                description=o.description,
                results_count=o.results_count,
            )
            for o in visible_options(question)
            if o.value and o.parameter
        ],
        multi_select=question.multi_select,
        allow_other=question.allow_other,
        none_of_these=question.none_of_these,
        hotlines=[Hotline(label=h.label, number=h.number) for h in hotlines_of(question)],
        v2_url=url,
    )


def build_graph(model: PlanModel, v2: V2Client, settings: Settings, checkpointer: Any = None):
    """Compile the graph. The model and the V2 client are passed in, so tests swap both."""

    def plan_of(state: AgentState) -> CarePlan:
        raw = state.get("care_plan") or {}
        plan = CarePlan.model_validate(raw)
        plan.tenant_id = v2.tenant_id
        plan.locale = v2.locale
        return plan

    def mode_of(state: AgentState) -> str:
        return state.get("mode") or settings.default_mode

    # ---- entry: a tap, a new message, or nothing to do ----

    def entry(state: AgentState) -> str:
        if state.get("actions"):
            return "apply_actions"
        if len(_humans(state)) > state.get("turn", 0):
            return "read"
        return END

    async def apply_actions(state: AgentState) -> dict[str, Any]:
        plan = plan_of(state)
        for raw in state.get("actions") or []:
            plan = apply_action(plan, Action.model_validate(raw))
        return {"care_plan": plan.model_dump(), "actions": []}

    # ---- read ----

    async def read(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        humans = _humans(state)
        turn = len(humans)
        transcript = [
            m
            for m in state.get("messages", [])
            if isinstance(m, HumanMessage)
            or (isinstance(m, AIMessage) and m.content and not m.tool_calls)
        ]
        plan = plan_of(state)
        update = sanitize(await model.read(transcript, plan, config))
        plan = apply_update(plan, update, turn, take_needs=mode_of(state) == "agent_led")
        return {
            "care_plan": plan.model_dump(),
            "turn": turn,
            "queries": {q.urgency: q.query for q in update.search_queries},
            # New words: answers remembered for the old words must not hide a question.
            "asked": [],
            "mode": mode_of(state),
        }

    # ---- search ----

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

    async def search(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        plan = plan_of(state)
        turn = state.get("turn", 0)
        queries = state.get("queries") or {}
        asked = list(state.get("asked") or [])
        needs = sendable_needs(plan)
        relay = mode_of(state) == "relay" or not needs
        place = plan.place
        where: dict[str, Any] = {}
        if place and place.region:
            where["region"] = tuple(place.region)
        elif place and place.coords:
            where["coords"] = place.coords

        # (purpose, the needs the call is for, its parameters)
        jobs: list[tuple[str, list[PlanNeed], SearchParams]] = []
        if state.get("checked_turn", 0) != turn and _humans(state):
            # The person's own words, once per message, read only for the emergency question.
            # A rewritten query could hide danger, so this is the one call that sends them.
            words = _text(_humans(state)[-1])[:MAX_QUERY_CHARS]
            jobs.append(("emergency_check", [], SearchParams(query=words, clarify="never", limit=CHECK_LIMIT)))
        if plan.danger:
            # The one place the agent acts before V2 does: it heard danger, so it says so.
            written = next(iter(queries.values()), None)
            jobs.append(("search", needs, SearchParams(
                query=_query_for(plan, needs, written), needs=tuple(n.code for n in needs),
                passed_needs=tuple(plan.passed_needs), urgency="U-0", clarify="never",
                limit=settings.result_limit, **where)))
        elif relay:
            written = queries.get(most_urgent(needs) or "U-X") or next(iter(queries.values()), None)
            jobs.append(("search", needs, SearchParams(
                query=_query_for(plan, needs, written), needs=tuple(n.code for n in needs),
                passed_needs=tuple(plan.passed_needs), urgency=most_urgent(needs),  # type: ignore[arg-type]
                limit=settings.result_limit, **where)))
        else:
            for urgency, group in urgency_groups(needs):
                jobs.append(("search", group, SearchParams(
                    query=_query_for(plan, group, queries.get(urgency)),
                    needs=tuple(n.code for n in group), passed_needs=tuple(plan.passed_needs),
                    urgency=None if urgency == "U-X" else urgency,  # type: ignore[arg-type]
                    clarify="never", limit=settings.result_limit, **where)))

        async def call(params: SearchParams):
            try:
                return await v2.search(params)
            except V2Error as error:
                return error

        results = await asyncio.gather(*(call(params) for _, _, params in jobs))

        calls = [V2Call.model_validate(c) for c in state.get("v2_calls") or []]
        to_present: list[str] = list(state.get("to_present") or [])
        answered: list[tuple[SearchResponse, str]] = []
        relay_answer: tuple[SearchResponse, str] | None = None
        error_text: str | None = None
        for (purpose, group, params), result in zip(jobs, results):
            codes = [n.code for n in group]
            if isinstance(result, V2Error):
                calls.append(V2Call(url=result.url, purpose=purpose, status=result.status,  # type: ignore[arg-type]
                                    urgency=params.urgency, needs=codes, query=params.query, turn=turn))
                error_text = f"The search service answered {result.status}."
                continue
            response = result.response
            calls.append(V2Call(url=result.url, purpose=purpose, urgency=params.urgency,  # type: ignore[arg-type]
                                needs=codes, query=params.query, total=total_of(response),
                                weak_match=response.weak_match, turn=turn))
            answered.append((response, result.url))
            if purpose != "search":
                continue
            if relay and not plan.danger:
                relay_answer = (response, result.url)
            if not codes:
                # No confirmed need yet: show V2's guesses as badges, and the hits in one group.
                for guess in response.intent.needs:
                    if guess.state == "use" and plan.need(guess.value) is None:
                        plan.needs.append(PlanNeed(
                            code=guess.value, label=label_of(guess.value), origin="v2_inferred",
                            turn=turn, intent=IntentEcho(source=guess.source, state=guess.state,
                                                         confidence=guess.confidence)))
                if response.hits:
                    if plan.need(UNKNOWN_NEED) is None:
                        plan.needs.append(PlanNeed(code=UNKNOWN_NEED, label=label_of(UNKNOWN_NEED),
                                                   origin="v2_inferred", turn=turn))
                    codes = [UNKNOWN_NEED]
            else:
                plan.needs = [n for n in plan.needs if n.code != UNKNOWN_NEED]
            for code in file_results(plan, codes, response, result.url, params.query):
                if code not in to_present:
                    to_present.append(code)

        # Decide. An emergency question in any answer comes first.
        pending: QuestionPayload | None = None
        card: ShowEmergencyArgs | None = None
        emergencies = [
            (question, url)
            for response, url in answered
            if (question := emergency_question_of(response)) is not None
        ]
        if plan.danger:
            # U-0 was sent, so V2's hotline-only answer is the one to show: a question with
            # answers would ask what the person already said.
            emergencies.sort(key=lambda item: bool(visible_options(item[0])))
        for question, url in emergencies:
            payload = _question_payload(question, url)
            if payload.options and not plan.danger:
                if question.id not in asked:
                    pending = payload
            else:
                # Hotlines only (a caller U-0): nothing to answer, so it is a card.
                card = ShowEmergencyArgs(stem=payload.stem, hotlines=payload.hotlines,
                                         placement=payload.placement, v2_url=url)
            break
        if pending is None and relay_answer and state.get("questions_asked", 0) < settings.question_limit:
            response, url = relay_answer
            for question in response.questions:
                if canonical_type(question.type) == "emergency" or question.id in asked:
                    continue
                payload = _question_payload(question, url)
                if payload.options or payload.allow_other:
                    pending = payload
                    break

        return {
            "care_plan": plan.model_dump(),
            "v2_calls": [c.model_dump() for c in calls],
            "checked_turn": turn,
            "to_present": to_present,
            "pending_question": pending.model_dump() if pending else None,
            "emergency_card": card.model_dump() if card else state.get("emergency_card"),
            "search_error": error_text,
        }

    def after_search(state: AgentState) -> str:
        pending = state.get("pending_question")
        if pending and (pending["kind"] == "emergency" or pending["placement"] != "with_results"):
            return "ask"
        return "present"

    # ---- ask ----

    async def ask(state: AgentState) -> dict[str, Any]:
        payload = QuestionPayload.model_validate(state["pending_question"])
        raw = interrupt(payload.model_dump())
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except ValueError:
                raw = {"other": raw}
        answer = QuestionAnswer.model_validate(raw or {})
        plan = plan_of(state)
        turn = state.get("turn", 0)
        out: dict[str, Any] = {
            "pending_question": None,
            "asked": [*(state.get("asked") or []), payload.id],
        }
        if payload.kind != "emergency":
            out["questions_asked"] = state.get("questions_asked", 0) + 1
        if answer.other and answer.other.strip():
            # New text goes back to read, so the emergency check runs on it too.
            out["messages"] = [HumanMessage(content=answer.other.strip())]
            return out
        question = Question(
            id=payload.id, type=payload.type, placement=payload.placement, stem=payload.stem,
            options=[o.model_dump() for o in payload.options],
        )
        picked = [] if answer.skipped else answer.picked
        changes = answer_changes(
            question, picked, [n.code for n in sendable_needs(plan)], plan.passed_needs
        )
        if payload.kind == "emergency":
            if changes.urgency == "U-0":
                plan.danger = True
                changes.urgency = None
            elif changes.urgency == "U-X":
                changes.urgency = None  # a skip: the numbers stay, nothing is written
        plan = apply_answer(plan, changes, turn)
        out["care_plan"] = plan.model_dump()
        return out

    def after_ask(state: AgentState) -> str:
        return "read" if len(_humans(state)) > state.get("turn", 0) else "search"

    # ---- present ----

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

    async def present(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        plan = plan_of(state)
        turn = state.get("turn", 0)
        calls = [V2Call.model_validate(c) for c in state.get("v2_calls") or []]
        messages: list[AnyMessage] = []
        if state.get("emergency_card"):
            messages += await _draw(SHOW_EMERGENCY, state["emergency_card"], config)
        shown: list[str] = []
        for code in state.get("to_present") or []:
            need = plan.need(code)
            if need is None or need.origin == "v2_inferred" and code != UNKNOWN_NEED:
                continue
            call = next((c for c in reversed(calls) if c.url == need.v2_url), None)
            total = call.total if call else None
            args = ShowResourcesArgs(
                need_code=need.code, need_label=need.label, urgency=need.urgency,
                urgency_label=label_of(need.urgency), query=need.query, v2_url=need.v2_url,
                total=total, weak_match=bool(call and call.weak_match),
                resources=need.candidates,
                ui=resource_carousel(
                    need.code, need.label, need.urgency, label_of(need.urgency), need.query,
                    total, need.candidates, call.needs if call else [],
                ),
            )
            messages += await _draw(SHOW_RESOURCES, args.model_dump(), config)
            shown.append(f"{need.label} ({label_of(need.urgency)}): {len(need.candidates)} services")
        out: dict[str, Any] = {"to_present": [], "emergency_card": None, "search_error": None}
        if shown or state.get("replied_turn", 0) != turn or state.get("search_error"):
            notes = "; ".join(n.text for n in plan.case_notes) or "none"
            about = ", ".join(
                c.label + (f" ({c.value})" if c.value else "")
                for c in [*plan.characteristics, *(b for n in plan.needs for b in n.barriers)]
            ) or "none"
            context = "\n".join([
                f"Needs and results: {'; '.join(shown) or 'no results yet'}",
                f"About the person: {about}",
                f"Case notes: {notes}",
                f"A question card follows your message: {'yes' if state.get('pending_question') else 'no'}",
                f"Search problem: {state.get('search_error') or 'none'}",
            ])
            last = _text(_humans(state)[-1]) if _humans(state) else ""
            messages.append(await model.reply(context, last, config))
            out["replied_turn"] = turn
        out["messages"] = messages
        return out

    def after_present(state: AgentState) -> str:
        return "ask" if state.get("pending_question") else END

    builder = StateGraph(AgentState, output_schema=SharedOutput)
    builder.add_node("apply_actions", apply_actions)
    builder.add_node("read", read)
    builder.add_node("search", search)
    builder.add_node("ask", ask)
    builder.add_node("present", present)
    builder.add_conditional_edges(START, entry, {"apply_actions": "apply_actions", "read": "read", END: END})
    builder.add_edge("apply_actions", END)
    builder.add_edge("read", "search")
    builder.add_conditional_edges("search", after_search, {"ask": "ask", "present": "present"})
    builder.add_conditional_edges("ask", after_ask, {"read": "read", "search": "search"})
    builder.add_conditional_edges("present", after_present, {"ask": "ask", END: END})
    return builder.compile(checkpointer=checkpointer or MemorySaver())
