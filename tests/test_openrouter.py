"""The OpenRouter model, against a mocked OpenRouter. No key and no network.

This pins what a first live run depends on: every request carries the data-collection and
latency preferences and the thread as session_id, the Read step sends the needs tool and
stays out of the AG-UI stream, and the ack and the reply stream as text.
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

from .support import BASE_URL, TENANT, user_text
from .test_agui import Wire, types

UPDATE = {
    "needs": [{"code": "N-FOD-02", "urgency": "U-X"}, {"code": "N-MADE-UP", "urgency": "U-1"}],
    "search_queries": [{"urgency": "U-X", "query": "WIC office"}],
    "stance_direction": "S-DIR-SEEK",
}
REPLY = ["Here are ", "WIC offices ", "near you."]
ACK = ["I hear you. ", "I am looking for a WIC office now."]
PROVIDER = {"data_collection": "deny", "preferred_max_latency": {"p90": 2.5}}


def by_kind(requests: list[dict]) -> dict[str, dict]:
    """The three calls of a turn, by what they are for. Ack and read run at once."""
    kinds = {}
    for body in requests:
        if body.get("tools"):
            kinds["read"] = body
        elif body["messages"][0]["content"] == ACK_PROMPT:
            kinds["ack"] = body
        else:
            kinds["reply"] = body
    return kinds


def _sse(chunks: list[dict]) -> bytes:
    lines = [f"data: {json.dumps(c)}\n\n" for c in chunks] + ["data: [DONE]\n\n"]
    return "".join(lines).encode()


def openrouter(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    openrouter.requests.append(body)
    base = {"id": "gen-1", "object": "chat.completion", "created": 1, "model": body["model"]}
    if body.get("tools"):
        message = {
            "role": "assistant",
            "content": None,
            "tool_calls": [{
                "id": "call_1", "type": "function",
                "function": {"name": "update_care_plan", "arguments": json.dumps(UPDATE)},
            }],
        }
        return httpx.Response(200, json={
            **base, "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls"}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        })
    chunk = {**base, "object": "chat.completion.chunk"}
    chunks = [{**chunk, "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}]}]
    parts = ACK if body["messages"][0]["content"] == ACK_PROMPT else REPLY
    chunks += [{**chunk, "choices": [{"index": 0, "delta": {"content": part}}]} for part in parts]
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


async def test_the_read_step_sends_the_needs_tool_and_denies_data_collection(wire):
    await wire.run(user_text("wic"))
    assert len(openrouter.requests) == 3
    calls = by_kind(openrouter.requests)
    read = calls["read"]
    assert read["tools"][0]["function"]["name"] == "update_care_plan"
    assert read["tool_choice"]["function"]["name"] == "update_care_plan"
    for body in calls.values():
        # The same model name and session on every call keeps the provider's cache warm.
        assert body["model"] == "test/model"
        assert body["provider"] == PROVIDER
        assert body["session_id"] == wire.thread
        assert body["cache_control"] == {"type": "ephemeral"}
        assert "order" not in body["provider"]
    # The vocabulary is in the prompt, and the tool closes the need code to the pinned list.
    assert "N-FOD-02: Food Stamps and WIC" in read["messages"][0]["content"]
    codes = read["tools"][0]["function"]["parameters"]["$defs"]["NeedUpdate"]["properties"]["code"]["enum"]
    assert len(codes) == 90
    # A code the model made up is dropped before it can reach V2.
    assert [n["code"] for n in wire.state["care_plan"]["needs"]] == ["N-FOD-02"]


async def test_the_read_step_stays_out_of_the_stream_and_the_reply_streams(wire):
    events = await wire.run(user_text("wic"))
    tools = [e["tool_call_name"] for e in events if e["type"] == "TOOL_CALL_START"]
    assert tools == ["show_resources"], "the update_care_plan call must not be drawn"
    deltas = [e["delta"] for e in events if e["type"] == "TEXT_MESSAGE_CONTENT"]
    assert deltas == ACK + REPLY
    assert types(events).count("TEXT_MESSAGE_START") == 2
    calls = by_kind(openrouter.requests)
    # The ack is capped, and gets only the person's words.
    assert calls["ack"]["max_tokens"] == ACK_MAX_TOKENS and calls["ack"]["stream"] is True
    # A reasoning model would spend the cap thinking and write nothing.
    assert calls["ack"]["reasoning"] == {"enabled": False}
    assert "reasoning" not in calls["read"] and "reasoning" not in calls["reply"]
    assert calls["ack"]["messages"][1]["content"] == user_text("wic")
    # The reply prompt gets what was found and what the ack said, never the hotlines or the key.
    reply = calls["reply"]
    assert "Food Stamps and WIC" in reply["messages"][0]["content"]
    assert "".join(ACK) in reply["messages"][0]["content"]
    assert "sk-or-test" not in json.dumps(events, default=str)
    # The messages the page keeps hold the cards and one reply.
    roles = [m.role for m in wire.messages]
    assert roles.count("assistant") == 3 and roles[-1] == "assistant"
