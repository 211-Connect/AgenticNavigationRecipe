"""Run the agent from a command line. This is also how the tests run it.

  care-plan --offline --scenario veteran     a scripted conversation, no keys
  care-plan --offline --list                 the scripted scenarios
  care-plan                                  talk to it: OpenRouter and live V2 (needs .env)
"""

from __future__ import annotations

import argparse
import asyncio
import uuid
from typing import Any

from langchain_core.messages import AIMessage, HumanMessage

from sune import CarePlan, label_of

from .models import load_scenarios
from .runtime import build_agent
from .tracing import build_tracer
from .settings import get_settings


def _print_new(result: dict[str, Any], seen: set[str]) -> None:
    for call in result.get("v2_calls", []):
        if call["url"] not in seen:
            seen.add(call["url"])
            print(f"  V2 {call['purpose']:<15} {call['status']} total={call['total']}  {call['url']}")
    for message in result.get("messages", []):
        if not isinstance(message, AIMessage) or message.id in seen:
            continue
        seen.add(message.id or "")
        for call in message.tool_calls:
            args = call["args"]
            if call["name"] == "show_resources":
                print(f"  [cards] {args['need_label']} ({args['urgency_label']}), query: {args['query']!r}")
                for r in args["resources"][:3]:
                    covers = ", ".join(label_of(c) for c in r["matched_needs"]) or "keyword match"
                    print(f"     - {r['name']} / {r['organization']} / {r['phone']}  [{covers}]")
            elif call["name"] == "ask_emergency":
                numbers = ", ".join(f"{h['label']}: {h['number']}" for h in args["hotlines"])
                print(f"  [EMERGENCY QUESTION {args['placement']}] {args['stem']}  {numbers}")
                for option in args["options"]:
                    print(f"     [{option['value']}] {option['label']}")
            elif call["name"] == "show_followups":
                kind = "refine" if args.get("purpose") == "refine" else "question"
                for question in args["questions"]:
                    print(f"  [{kind} {question['id']}] {question['stem']}")
                    for choice in question["choices"]:
                        print(f"     [{choice['value']}] {choice['label']}")
            elif call["name"] == "ask_place":
                print(f"  [PLACE QUESTION] {args['stem']}  ({args['note']})")
            elif call["name"] == "show_emergency":
                numbers = ", ".join(f"{h['label']}: {h['number']}" for h in args["hotlines"])
                print(f"  [EMERGENCY {args['placement']}] {args['stem']}  {numbers}")
        if message.content:
            print(f"agent> {message.content}")


def _print_plan(plan: CarePlan) -> None:
    print("\ncare plan")
    for need in plan.needs:
        echo = f" [V2: {need.intent.source}/{need.intent.state}]" if need.intent else ""
        print(f"  {need.code} {need.label} - {label_of(need.urgency)}{echo}")
        for resource in need.resources:
            print(f"     + {resource.name}")
    for note in [plan.stance_direction, plan.stance_relationship, *plan.characteristics]:
        if note:
            value = f": {note.value}" if note.value else ""
            print(f"  ({note.code} {note.label}{value}; not sent to V2 yet)")
    for note in plan.case_notes:
        print(f"  note: {note.text} (never sent to V2)")


async def _open_questions(graph, config) -> dict[str, tuple[str, str]]:
    """The choices on screen now: value -> (tap kind, question id)."""
    state = (await graph.aget_state(config)).values
    out: dict[str, tuple[str, str]] = {}
    emergency = state.get("triage_question")
    if emergency:
        for option in emergency["options"]:
            out[option["value"]] = ("emergency", emergency["id"])
    for qid, question in (state.get("followups") or {}).items():
        for choice in question["choices"]:
            out.setdefault(choice["value"], ("followup", qid))
    return out


class TapNotShown(Exception):
    """A scripted tap whose choice is not on screen: the model drew other questions."""


async def _tap(graph, config, values: list[str]) -> dict[str, Any]:
    """Send taps the way the page does after a run: as shared state, then a run.

    A value that no open question offers cannot be tapped. Sending the run anyway gave the
    agent an empty one (LangSmith, 2026-11: ten scripted runs a day ended on a turn with no
    words and no taps), and the scenario went on as if it had been answered.
    """
    open_now = await _open_questions(graph, config)
    missing = [v for v in values if v not in open_now]
    if missing:
        raise TapNotShown(
            f"not on screen: {', '.join(missing)}. Open now: {', '.join(open_now) or 'nothing'}")
    taps: dict[tuple[str, str], list[str]] = {}
    for value in values:
        taps.setdefault(open_now[value], []).append(value)
    payload = [{"kind": kind, "question_id": qid, "picked": picked} for (kind, qid), picked in taps.items()]
    return await graph.ainvoke({"taps": payload}, config)


async def run(args: argparse.Namespace) -> None:
    settings = get_settings()
    if args.offline:
        settings = settings.model_copy(update={"demo_offline": True})
    scenarios = load_scenarios()
    if args.list:
        for name, scenario in scenarios.items():
            print(f"{name:<10} {scenario['title']}: {scenario['proves']}")
        return
    tracer = build_tracer(settings)
    graph = build_agent(settings, tracer=tracer)
    try:
        await _converse(args, graph, scenarios)
    finally:
        tracer.flush()


async def _converse(args: argparse.Namespace, graph, scenarios: dict[str, Any]) -> None:
    config = {"configurable": {"thread_id": str(uuid.uuid4())}}
    seen: set[str] = set()
    if args.scenario:
        for turn in scenarios[args.scenario]["turns"]:
            if "plan_done" in turn:
                continue  # code starts it, after the add that covers every need
            if "next" in turn or "skip_place" in turn:
                kind = "next_need" if "next" in turn else "skip_place"
                print(f"\n  you tap> {'Next need' if kind == 'next_need' else 'Search without a place'}")
                result = await graph.ainvoke({"actions": [{"type": kind}]}, config)
            elif "taps" in turn:
                print(f"\n  you tap> {', '.join(turn['taps'])}")
                try:
                    result = await _tap(graph, config, turn["taps"])
                except TapNotShown as error:
                    # The scenario left the script: what follows would test nothing.
                    raise SystemExit(f"\nscenario {args.scenario} stopped: {error}") from None
            else:
                print(f"\nyou> {turn['user']}")
                result = await graph.ainvoke({"messages": [HumanMessage(content=turn["user"])]}, config)
            _print_new(result, seen)
    else:
        while True:
            raw = input("\nyou (text, 'tap value[,value]', 'next' or 'skip place')> ").strip()
            if raw in ("", "quit", "exit"):
                break
            if raw in ("next", "skip place"):
                kind = "next_need" if raw == "next" else "skip_place"
                result = await graph.ainvoke({"actions": [{"type": kind}]}, config)
            elif raw.startswith("tap "):
                try:
                    result = await _tap(graph, config, [v.strip() for v in raw[4:].split(",") if v.strip()])
                except TapNotShown as error:
                    print(f"  {error}")
                    continue
            else:
                result = await graph.ainvoke({"messages": [HumanMessage(content=raw)]}, config)
            _print_new(result, seen)
    final = await graph.aget_state(config)
    _print_plan(CarePlan.model_validate(final.values.get("care_plan") or {}))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--offline", action="store_true", help="scripted model and recorded V2 answers")
    parser.add_argument("--scenario", help="play a scripted scenario from fixtures/scenarios")
    parser.add_argument("--list", action="store_true", help="list the scenarios")
    asyncio.run(run(parser.parse_args()))


if __name__ == "__main__":
    main()
