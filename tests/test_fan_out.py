"""Ack and triage: what happens the moment a message arrives. No keys, no network.

* The ack streams before any V2 answer or read result.
* Triage (V2's emergency check) runs once per typed message, never on a tap.
* Its emergency question reaches the page before the agent's first step ends, ahead of every card.
* There is one path: no mode in the shared state.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

import pytest

from care_plan_api.contract import SharedState
from care_plan_api.offline import replay

from .support import CountingModel, Session, user_text
from .test_agui import Wire

pytestmark = pytest.mark.usefixtures("v2_mock")

ROOT = Path(__file__).resolve().parents[1]


def checks(s: Session) -> list[str]:
    return [dict(parse_qsl(urlsplit(c["url"]).query))["query"] for c in s.calls("emergency_check")]


async def test_the_ack_streams_before_any_v2_answer_or_model_step(v2_mock, fixtures):
    log: list[str] = []
    handler = replay(fixtures, strict=True)

    async def slow_v2(request):
        await asyncio.sleep(0.2)
        log.append("v2 answered")
        return handler(request)

    class SlowStep(CountingModel):
        async def agent_step(self, step, config):
            await asyncio.sleep(0.2)
            log.append("step done")
            return await super().agent_step(step, config)

    v2_mock.routes.clear()
    v2_mock.route(host="v2.test").mock(side_effect=slow_v2)
    wire = Wire(model=SlowStep())

    def seen(event):
        if event["type"] in ("TEXT_MESSAGE_CONTENT", "TOOL_CALL_START"):
            log.append(event["type"])

    await wire.run(user_text("veteran"), on_event=seen)
    assert log[0] == "TEXT_MESSAGE_CONTENT", log
    assert log.index("TEXT_MESSAGE_CONTENT") < log.index("v2 answered") < log.index("TOOL_CALL_START")
    assert log.index("TEXT_MESSAGE_CONTENT") < log.index("step done")
    assert wire.model.acks == 1


async def test_triage_runs_once_per_typed_message_and_never_on_a_tap():
    s = Session()
    await s.say(user_text("veteran"))
    assert checks(s) == [user_text("veteran")]
    shared = s.plan.needs[0].candidates[0].id
    await s.act(type="add", resource_id=shared, need_code="N-HOU-02")
    await s.act(type="dismiss", resource_id=s.plan.needs[0].candidates[1].id)
    assert checks(s) == [user_text("veteran")]
    assert s.model.acks == 1  # a tap is not a message: no ack either

    s = Session()
    await s.say(user_text("dialysis"))
    await s.tap_emergency("U-1")  # a tapped answer: no new words, no triage
    assert checks(s) == [user_text("dialysis")]

    s = Session()
    await s.say(user_text("vague"))
    await s.tap_followup("food")
    assert checks(s) == [user_text("vague")]
    await s.say(user_text("unsafe"))  # typed in the own-words box: a new message
    assert checks(s) == [user_text("vague"), user_text("unsafe")]
    assert s.model.acks == 2
    # Triage sends no urgency, clarify=never and limit=1, every time.
    for call in s.calls("emergency_check"):
        p = dict(parse_qsl(urlsplit(call["url"]).query))
        assert (p["clarify"], p["limit"], "urgency" in p) == ("never", "1", False)


async def test_the_emergency_question_reaches_the_page_before_the_model_and_before_cards():
    """The agent's first step cannot finish until the page has the question: if triage
    waited for the model, this test would time out instead of passing."""
    shown = asyncio.Event()

    class WaitsForThePopup(CountingModel):
        async def agent_step(self, step, config):
            if step.step == 0:
                await asyncio.wait_for(shown.wait(), timeout=5)
            return await super().agent_step(step, config)

    wire = Wire(model=WaitsForThePopup())

    def seen(event):
        if event["type"] == "TOOL_CALL_START" and event["tool_call_name"] == "ask_emergency":
            shown.set()

    events = await wire.run(user_text("unsafe"), on_event=seen)
    starts = [e for e in events if e["type"] == "TOOL_CALL_START"]
    assert starts[0]["tool_call_name"] == "ask_emergency"
    assert "show_resources" in [e["tool_call_name"] for e in starts[1:]]
    args = json.loads(next(
        e["delta"] for e in events
        if e["type"] == "TOOL_CALL_ARGS" and e["tool_call_id"] == starts[0]["tool_call_id"]
    ))
    assert (args["kind"], args["placement"]) == ("emergency", "popup")
    assert [h["number"] for h in args["hotlines"]] == ["988", "911"]


async def test_the_reply_does_not_repeat_the_ack():
    s = Session()
    await s.say(user_text("veteran"))
    ack, message = s.replies()
    assert ack not in message
    notes = next(m.content for m in s.model.seen[-1].messages if str(m.content).startswith("[Notes"))
    assert f"You already said this turn: {ack}" in notes


async def test_mode_is_gone_from_shared_state():
    assert "mode" not in SharedState.model_fields
    wire = Wire()
    events = await wire.run(user_text("dialysis"))
    for event in events:
        if event["type"] == "STATE_SNAPSHOT":
            assert "mode" not in event["snapshot"]
    # A page that still sends a mode is ignored: one path, agent-led.
    s = Session()
    await s.say(user_text("dialysis"), mode="relay")
    p = dict(parse_qsl(urlsplit(s.calls("search")[0]["url"]).query))
    assert p["needs"] == "N-HOU-05" and p["clarify"] == "never"
    assert "mode" not in s.result
    types = (ROOT / "packages/ui-types/src/index.ts").read_text(encoding="utf-8")
    shared = types[types.index("export interface SharedState"):]
    shared = shared[: shared.index("}")]
    assert "mode" not in shared and "agent_led" not in types
