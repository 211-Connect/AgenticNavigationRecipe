"""Step 4: the AG-UI contract. What the agent server emits, event by event.

A fork that swaps the agent only has to emit these events; a fork that swaps the page only
has to read them and know the two UI tool names.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

import httpx
import pytest
from ag_ui.core import RunAgentInput, UserMessage
from ag_ui_langgraph import LangGraphAgent
from fastapi.testclient import TestClient

from care_plan_api.graph import build_graph
from care_plan_api.settings import Settings
from v2_client import V2Client

from .support import BASE_URL, TENANT, CountingModel, user_text

pytestmark = pytest.mark.usefixtures("v2_mock")

SHARED_KEYS = {"messages", "tools", "care_plan", "actions", "v2_calls"}


class Wire:
    """Drive the agent the way an AG-UI client does: RunAgentInput in, events out."""

    def __init__(self, model: CountingModel | None = None, http: httpx.AsyncClient | None = None):
        self.model = model or CountingModel()
        v2 = V2Client(BASE_URL, TENANT, api_key="test-key", http=http or httpx.AsyncClient())
        graph = build_graph(self.model, v2, Settings(_env_file=None, demo_offline=True))
        self.agent = LangGraphAgent(name="care_plan", graph=graph)
        self.thread = str(uuid.uuid4())
        self.messages: list[Any] = []
        self.state: dict[str, Any] = {}

    async def run(
        self, text: str | None = None, state: dict | None = None, resume: Any = None,
        on_event: Any = None,
    ):
        if text:
            self.messages.append(UserMessage(id=str(uuid.uuid4()), role="user", content=text))
        forwarded = {"command": {"resume": json.dumps(resume)}} if resume is not None else {}
        run_input = RunAgentInput(
            thread_id=self.thread, run_id=str(uuid.uuid4()), messages=self.messages, tools=[],
            context=[], state={**self.state, **(state or {})}, forwarded_props=forwarded,
        )
        events = []
        async for event in self.agent.clone().run(run_input):
            data = event.model_dump(exclude_none=True, exclude={"raw_event"})
            data["type"] = str(data["type"]).split(".")[-1]
            if data["type"] == "STATE_SNAPSHOT":
                self.state = {k: v for k, v in data["snapshot"].items() if k not in ("messages", "tools")}
            if data["type"] == "MESSAGES_SNAPSHOT":
                self.messages = event.messages
            events.append(data)
            if on_event:
                on_event(data)
        return events


def types(events) -> list[str]:
    return [e["type"] for e in events if e["type"] not in ("RAW", "STEP_STARTED", "STEP_FINISHED")]


async def test_a_turn_is_a_stream_of_agui_events():
    wire = Wire()
    events = await wire.run(user_text("veteran"))
    seen = types(events)
    assert seen[0] == "RUN_STARTED" and seen[-1] == "RUN_FINISHED"
    # Cards are tool calls whose arguments are the card data.
    starts = [e for e in events if e["type"] == "TOOL_CALL_START"]
    assert [e["tool_call_name"] for e in starts] == ["show_resources", "show_resources"]
    args = json.loads(next(e for e in events if e["type"] == "TOOL_CALL_ARGS")["delta"])
    assert args["need_code"] == "N-HOU-02" and args["resources"][0]["name"]
    # Two text messages: the ack before any card, the reply after them.
    starts = [i for i, kind in enumerate(seen) if kind == "TEXT_MESSAGE_START"]
    assert len(starts) == 2
    assert starts[0] < seen.index("TOOL_CALL_START") and starts[1] > seen.index("TOOL_CALL_END")
    texts = [e["delta"] for e in events if e["type"] == "TEXT_MESSAGE_CONTENT"]
    assert texts[-1].startswith("Thank you for your service")
    # The care plan and the V2 URLs travel as shared state.
    final = [e for e in events if e["type"] == "STATE_SNAPSHOT"][-1]["snapshot"]
    assert [n["code"] for n in final["care_plan"]["needs"]] == ["N-HOU-02", "N-WRK-01"]
    assert [c["purpose"] for c in final["v2_calls"]] == ["emergency_check", "search"]


async def test_state_snapshots_carry_the_shared_state_and_no_bookkeeping():
    wire = Wire()
    events = await wire.run(user_text("hospital"))
    for event in events:
        if event["type"] == "STATE_SNAPSHOT":
            assert set(event["snapshot"]) <= SHARED_KEYS, set(event["snapshot"]) - SHARED_KEYS
    assert "test-key" not in json.dumps([e for e in events if e["type"] != "RAW"], default=str)


async def test_a_question_is_an_interrupt_and_the_answer_resumes_the_run():
    wire = Wire()
    events = await wire.run(user_text("unsafe"))
    (interrupt,) = [e for e in events if e["type"] == "CUSTOM" and e["name"] == "on_interrupt"]
    question = interrupt["value"] if isinstance(interrupt["value"], dict) else json.loads(interrupt["value"])
    assert (question["kind"], question["placement"]) == ("emergency", "popup")
    assert [h["number"] for h in question["hotlines"]] == ["988", "911"]
    # The question was drawn before the interrupt, as ask_emergency, with the same id.
    drawn = [e for e in events if e["type"] == "TOOL_CALL_START"]
    assert [e["tool_call_name"] for e in drawn] == ["ask_emergency"]
    assert types(events).index("TOOL_CALL_START") < events.index(interrupt)
    assert types(events)[-1] == "RUN_FINISHED"

    resumed = await wire.run(resume={"picked": ["U-0"]})
    names = [e["tool_call_name"] for e in resumed if e["type"] == "TOOL_CALL_START"]
    assert names == ["show_emergency", "show_resources"]
    assert wire.state["care_plan"]["danger"] is True
    assert wire.model.reads == 1


async def test_a_tap_is_a_state_write_then_a_run_with_no_model_and_no_v2_call():
    wire = Wire()
    await wire.run(user_text("veteran"))
    resource = wire.state["care_plan"]["needs"][0]["candidates"][0]["id"]
    calls, reads = len(wire.state["v2_calls"]), wire.model.reads
    events = await wire.run(
        state={"actions": [{"type": "add", "resource_id": resource, "need_code": "N-HOU-02"}]}
    )
    seen = types(events)
    assert "TOOL_CALL_START" not in seen and "TEXT_MESSAGE_START" not in seen
    assert seen[-1] == "RUN_FINISHED"
    plan = wire.state["care_plan"]
    assert [r["id"] for r in plan["needs"][0]["resources"]] == [resource]
    assert wire.state["actions"] == []
    assert (len(wire.state["v2_calls"]), wire.model.reads) == (calls, reads)
    # The conversation is still there for the next turn.
    roles = [m.role for m in wire.messages]
    assert roles.count("user") == 1 and "assistant" in roles


async def test_a_second_message_keeps_the_plan_and_adds_to_it():
    wire = Wire()
    await wire.run(user_text("veteran"))
    await wire.run(user_text("wic"))
    codes = [n["code"] for n in wire.state["care_plan"]["needs"]]
    assert codes == ["N-HOU-02", "N-WRK-01", "N-FOD-02"]
    assert [m.role for m in wire.messages].count("user") == 2


def test_the_server_exposes_one_agui_endpoint(monkeypatch):
    monkeypatch.setenv("DEMO_OFFLINE", "1")
    from care_plan_api import server, settings

    settings.get_settings.cache_clear()
    client = TestClient(server.create_app())
    assert client.get("/health").json()["offline"] is True
    assert client.get("/agent/health").json() == {"status": "ok", "agent": {"name": "care_plan"}}
    body = {
        "threadId": "t1", "runId": "r1", "tools": [], "context": [], "state": {},
        "forwardedProps": {},
        "messages": [{"id": "m1", "role": "user", "content": user_text("wic")}],
    }
    with client.stream("POST", "/agent", json=body, headers={"accept": "text/event-stream"}) as reply:
        assert reply.status_code == 200
        text = "".join(reply.iter_text())
    assert '"type":"RUN_STARTED"' in text and '"toolCallName":"show_resources"' in text
    assert '"type":"RUN_FINISHED"' in text
    settings.get_settings.cache_clear()
