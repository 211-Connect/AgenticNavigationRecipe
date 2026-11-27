"""The OpenRouter model, against a mocked OpenRouter. No key and no network.

This pins what a first live run depends on: every request carries the data-collection and
latency preferences, the cache marker and the thread as session_id; the agent's steps send
the four tools with tool_choice required and stay out of the AG-UI stream; the ack streams.
"""

from __future__ import annotations

import json

import httpx
import pytest
from ag_ui_langgraph import LangGraphAgent

from care_plan_api.graph import build_graph
from care_plan_api.models import OpenRouterModel
from care_plan_api.prompts import ACK_MAX_TOKENS, ACK_PROMPT
from care_plan_api.offline import replay
from care_plan_api.settings import Settings
from v2_client import V2Client

from .support import BASE_URL, NO_PLACE as PLAN_WITHOUT_PLACE, TENANT, user_text

#: WIC is met at a place; these tests are about the model, so the person gave none.
NO_PLACE = {"care_plan": PLAN_WITHOUT_PLACE}
from .test_agui import Wire

UPDATE = {
    "needs": [{"code": "N-FOD-02", "urgency": "U-X"}, {"code": "N-MADE-UP", "urgency": "U-1"}],
    "stance_direction": "S-DIR-SEEK",
}
SEARCH = {"needs": ["N-FOD-02"], "urgency": "U-X", "query": "WIC office"}
MESSAGE = "Here are WIC offices near you."
ACK = ["I hear you. ", "I am looking for a WIC office now."]
PROVIDER = {"data_collection": "deny", "preferred_max_latency": {"p90": 2.5}}


def by_kind(requests: list[dict]) -> dict[str, list[dict]]:
    """The calls of a turn, by what they are for. The ack and the first step run at once."""
    kinds: dict[str, list[dict]] = {"ack": [], "agent": []}
    for body in requests:
        kinds["agent" if body.get("tools") else "ack"].append(body)
    return kinds


def _sse(chunks: list[dict]) -> bytes:
    lines = [f"data: {json.dumps(c)}\n\n" for c in chunks] + ["data: [DONE]\n\n"]
    return "".join(lines).encode()


def openrouter(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    openrouter.requests.append(body)
    base = {"id": "gen-1", "object": "chat.completion", "created": 1, "model": body["model"]}
    if body.get("tools"):
        step = sum(1 for m in body["messages"] if m["role"] == "tool")
        calls = (
            [("update_case", UPDATE), ("search_v2", SEARCH)] if step == 0
            else [("present_plan", {"message": MESSAGE})]
        )
        message = {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {"id": f"call_{step}_{i}", "type": "function",
                 "function": {"name": name, "arguments": json.dumps(args)}}
                for i, (name, args) in enumerate(calls)
            ],
        }
        return httpx.Response(200, json={
            **base, "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls"}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        })
    chunk = {**base, "object": "chat.completion.chunk"}
    chunks = [{**chunk, "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}]}]
    assert body["messages"][0]["content"] == ACK_PROMPT
    chunks += [{**chunk, "choices": [{"index": 0, "delta": {"content": part}}]} for part in ACK]
    chunks += [{**chunk, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}]
    return httpx.Response(200, content=_sse(chunks), headers={"content-type": "text/event-stream"})


@pytest.fixture
def wire(fixtures):
    openrouter.requests = []
    settings = Settings(
        _env_file=None, openrouter_api_key="sk-or-test", openrouter_model="test/model",
        v2_tenant_id=TENANT, v2_api_key="test-key",
    )
    # Both clients get a transport that never leaves the process. The model's client is
    # passed in rather than patched: a patch that misses would send the request for real.
    def closed(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "openrouter.ai", f"unexpected host {request.url.host}"
        return openrouter(request)

    model = OpenRouterModel(settings, http_client=httpx.AsyncClient(transport=httpx.MockTransport(closed)))
    v2 = V2Client(
        BASE_URL, TENANT, api_key="test-key",
        http=httpx.AsyncClient(transport=httpx.MockTransport(replay(fixtures, strict=True))),
    )
    wire = Wire()
    wire.agent = LangGraphAgent(name="care_plan", graph=build_graph(model, v2, settings))
    yield wire


def test_a_missing_key_fails_at_start_with_a_clear_message():
    with pytest.raises(RuntimeError, match="OPENROUTER_API_KEY"):
        OpenRouterModel(Settings(_env_file=None, openrouter_api_key=""))


async def test_every_call_carries_the_routing_fields_and_the_agent_sends_its_tools(wire):
    await wire.run(user_text("wic"), state=NO_PLACE)
    calls = by_kind(openrouter.requests)
    assert (len(calls["ack"]), len(calls["agent"])) == (1, 2)
    for body in openrouter.requests:
        # The same model name and session on every call keeps the provider's cache warm.
        assert body["model"] == "test/model"
        assert body["provider"] == PROVIDER
        assert body["session_id"] == wire.thread
        assert body["cache_control"] == {"type": "ephemeral"}
        assert "order" not in body["provider"]
    first = calls["agent"][0]
    names = [t["function"]["name"] for t in first["tools"]]
    assert names == [
        "update_case", "search_v2", "ask_followups", "present_plan", "find_place", "set_place",
    ]
    assert first["tool_choice"] == "required"
    # The vocabulary is in the fixed prompt, and the case tool closes need codes to the list.
    assert "N-FOD-02: Food Stamps and WIC" in first["messages"][0]["content"]
    assert "search_queries" not in first["tools"][0]["function"]["parameters"]["properties"]
    # The second step sees the first step's tool calls and their results.
    second = calls["agent"][1]
    assert [m["role"] for m in second["messages"]][-3:] == ["assistant", "tool", "tool"]
    assert second["messages"][0]["content"] == first["messages"][0]["content"]
    # A code the model made up is dropped before it can reach V2.
    assert [n["code"] for n in wire.state["care_plan"]["needs"]] == ["N-FOD-02"]


async def test_the_agent_stays_out_of_the_stream_and_the_ack_streams(wire):
    events = await wire.run(user_text("wic"), state=NO_PLACE)
    tools = [e["tool_call_name"] for e in events if e["type"] == "TOOL_CALL_START"]
    assert tools == ["show_resources"], "the agent's own tool calls must not be drawn"
    deltas = [e["delta"] for e in events if e["type"] == "TEXT_MESSAGE_CONTENT"]
    assert deltas == [*ACK, MESSAGE]
    calls = by_kind(openrouter.requests)
    ack = calls["ack"][0]
    # The ack is capped, has reasoning off, and gets only the person's words.
    assert ack["max_tokens"] == ACK_MAX_TOKENS and ack["stream"] is True
    assert ack["reasoning"] == {"enabled": False}
    assert ack["messages"][1]["content"] == user_text("wic")
    assert all("reasoning" not in body for body in calls["agent"])
    # The second step's notes carry what the ack said, so the message does not repeat it.
    notes = calls["agent"][1]["messages"][-4]["content"]
    assert notes.startswith("[Notes") and "".join(ACK) in notes
    assert "sk-or-test" not in json.dumps(events, default=str)
    roles = [m.role for m in wire.messages]
    assert roles[-1] == "assistant"


async def test_a_slow_step_is_tried_again_on_the_next_provider():
    # Seen live (LangSmith, 2026-11-27): single agent steps of 18 and 31 s on one provider.
    import asyncio

    from langchain_core.messages import HumanMessage

    from care_plan_api.models import AgentStep

    seen: list[dict] = []

    async def slow_then_fast(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append(body)
        if len(seen) == 1:
            await asyncio.sleep(5)  # the first provider hangs; the step must not wait for it
        return openrouter(request)

    openrouter.requests = []
    settings = Settings(_env_file=None, openrouter_api_key="sk-or-test", openrouter_model="test/model",
                        openrouter_providers="anthropic, amazon-bedrock", model_step_timeout_s=0.2)
    model = OpenRouterModel(settings, http_client=httpx.AsyncClient(transport=httpx.MockTransport(slow_then_fast)))
    step = AgentStep(messages=[HumanMessage("Where is the WIC office?")], last_text="Where is the WIC office?")
    message = await asyncio.wait_for(
        model.agent_step(step, {"configurable": {"thread_id": "t-1"}}), timeout=3)
    assert [c["name"] for c in message.tool_calls] == ["update_case", "search_v2"]
    first, second = seen
    # The first try is the usual one: sticky to the conversation's provider, its cache warm.
    assert first["session_id"] == "t-1" and "order" not in first["provider"]
    # The retry names one provider and no session, keeping the privacy and latency preferences.
    assert second["provider"] == {**PROVIDER, "order": ["anthropic"], "allow_fallbacks": False}
    assert "session_id" not in second


async def test_with_no_providers_listed_a_slow_step_is_retried_on_the_fastest():
    import asyncio

    from langchain_core.messages import HumanMessage

    from care_plan_api.models import AgentStep

    seen: list[dict] = []

    async def slow_then_fast(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        if len(seen) == 1:
            await asyncio.sleep(5)
        return openrouter(request)

    openrouter.requests = []
    settings = Settings(_env_file=None, openrouter_api_key="sk-or-test", openrouter_model="test/model",
                        model_step_timeout_s=0.2)
    model = OpenRouterModel(settings, http_client=httpx.AsyncClient(transport=httpx.MockTransport(slow_then_fast)))
    step = AgentStep(messages=[HumanMessage("hi")], last_text="hi")
    await asyncio.wait_for(model.agent_step(step, {"configurable": {"thread_id": "t-2"}}), timeout=3)
    assert seen[1]["provider"] == {**PROVIDER, "sort": "latency"} and "session_id" not in seen[1]
