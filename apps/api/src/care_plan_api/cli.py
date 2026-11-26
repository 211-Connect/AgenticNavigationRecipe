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
from langgraph.types import Command

from sune import CarePlan, label_of

from .models import load_scenarios
from .runtime import build_agent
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
                print(f"  [emergency question drawn, {args['placement']}] {args['stem']}")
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


async def _question(graph, config) -> dict[str, Any] | None:
    snapshot = await graph.aget_state(config)
    for task in snapshot.tasks:
        for item in task.interrupts:
            return item.value
    return None


async def run(args: argparse.Namespace) -> None:
    settings = get_settings()
    if args.offline:
        settings = settings.model_copy(update={"demo_offline": True})
    scenarios = load_scenarios()
    if args.list:
        for name, scenario in scenarios.items():
            print(f"{name:<10} {scenario['title']}: {scenario['proves']}")
        return
    graph = build_agent(settings)
    config = {"configurable": {"thread_id": str(uuid.uuid4())}}
    seen: set[str] = set()
    scenario = scenarios[args.scenario] if args.scenario else None
    turns = iter(scenario["turns"]) if scenario else None
    answers = iter(scenario["answers"]) if scenario else iter(())
    pending: dict[str, Any] | None = None
    while True:
        if turns is not None:
            turn = next(turns, None)
            if turn is None:
                break
            text = turn["user"]
            print(f"\nyou> {text}")
        else:
            text = input("\nyou> ").strip()
            if text in ("", "quit", "exit"):
                break
        result = await graph.ainvoke({"messages": [HumanMessage(content=text)]}, config)
        _print_new(result, seen)
        while (question := await _question(graph, config)) is not None:
            print(f"  [{question['kind']} question, {question['placement']}] {question['stem']}")
            for hotline in question["hotlines"]:
                print(f"     call {hotline['number']} ({hotline['label']})")
            for i, option in enumerate(question["options"], 1):
                print(f"     {i}. {option['label']}")
            values = {option["value"] for option in question["options"]}
            if turns is not None:
                # A scripted answer is for one question. Live V2 may ask others first: those
                # are skipped, and the answer waits for the question that offers it.
                pending = pending or next(answers, None)
                if pending and set(pending.get("picked", [])) & values:
                    answer, pending = pending, None
                else:
                    answer = {"skipped": True}
                print(f"  you tap> {answer}")
            else:
                raw = input("  number, text, or empty to skip> ").strip()
                if raw.isdigit() and 0 < int(raw) <= len(question["options"]):
                    answer = {"picked": [question["options"][int(raw) - 1]["value"]]}
                elif raw:
                    answer = {"other": raw}
                else:
                    answer = {"skipped": True}
            result = await graph.ainvoke(Command(resume=answer), config)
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
