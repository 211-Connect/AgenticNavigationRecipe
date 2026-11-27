"""Tracing is optional and behind an adapter: off by default, LangSmith when configured, and
any other framework with three methods."""

from __future__ import annotations

import uuid
from typing import Any

import httpx
import pytest
from langchain_core.callbacks import AsyncCallbackHandler
from langchain_core.messages import HumanMessage
from langchain_core.tracers.langchain import LangChainTracer

from care_plan_api import tracing
from care_plan_api.graph import build_graph
from care_plan_api.settings import Settings
from care_plan_api.tracing import LangSmithTracer, NoTracer, build_tracer, traced
from v2_client import V2Client

from .support import BASE_URL, TENANT, CountingModel, user_text

KEYS = {"langsmith_tracing": True, "langsmith_api_key": "lsv2_test"}


def settings(**values: Any) -> Settings:
    return Settings(_env_file=None, **values)


def test_a_fresh_clone_traces_nothing():
    assert isinstance(build_tracer(settings()), NoTracer)
    # The switch without a key, or a key without the switch, is not enough.
    assert isinstance(build_tracer(settings(langsmith_tracing=True)), NoTracer)
    assert isinstance(build_tracer(settings(langsmith_api_key="lsv2_test")), NoTracer)


def test_langsmiths_own_variables_turn_it_on():
    tracer = build_tracer(settings(**KEYS, langsmith_project="care-plans"))
    assert isinstance(tracer, LangSmithTracer)
    (handler,) = tracer.callbacks()
    assert isinstance(handler, LangChainTracer)
    assert handler.project_name == "care-plans"
    assert tracer.destination == "project care-plans"


def test_an_agent_address_wins_over_a_project():
    tracer = build_tracer(settings(**KEYS, langsmith_project="ignored",
                                   langsmith_agent_id="agenticnavigation-c211",
                                   langsmith_agent_environment="local"))
    assert tracer.destination == "agent agenticnavigation-c211 (local)"
    assert tracer.metadata()["environment"] == "local"


def test_offline_runs_are_not_traced_unless_asked():
    assert isinstance(build_tracer(settings(**KEYS, demo_offline=True)), NoTracer)
    assert isinstance(build_tracer(settings(**KEYS, demo_offline=True, tracing="langsmith")), LangSmithTracer)
    assert isinstance(build_tracer(settings(**KEYS, tracing="none")), NoTracer)
    assert isinstance(build_tracer(settings(**KEYS, tracing="nope")), NoTracer)
    # Asked for by name with no key: no traces, and the agent still starts.
    assert isinstance(build_tracer(settings(tracing="langsmith")), NoTracer)


class Recorder(AsyncCallbackHandler):
    def __init__(self) -> None:
        self.chains: list[str] = []
        self.metadata: list[dict[str, Any]] = []

    async def on_chain_start(self, serialized, inputs, *, metadata=None, name=None, **kwargs):
        self.chains.append(name or "")
        self.metadata.append(dict(metadata or {}))


class RecordingTracer:
    """Another framework: a callback handler and some metadata is all an adapter is."""

    name = "recording"

    def __init__(self) -> None:
        self.handler = Recorder()
        self.flushed = False

    def callbacks(self):
        return [self.handler]

    def metadata(self):
        return {"app": "test"}

    def flush(self):
        self.flushed = True


@pytest.mark.usefixtures("v2_mock")
async def test_another_tracer_sees_every_node_of_a_run(monkeypatch):
    recording = RecordingTracer()
    monkeypatch.setitem(tracing.TRACERS, "recording", lambda _: recording)
    tracer = build_tracer(settings(tracing="recording"))
    assert tracer is recording
    async with httpx.AsyncClient() as http:
        v2 = V2Client(BASE_URL, TENANT, api_key="test-key", http=http)
        graph = traced(build_graph(CountingModel(), v2, settings(demo_offline=True)), tracer)
        thread = str(uuid.uuid4())
        await graph.ainvoke({"messages": [HumanMessage(content=user_text("veteran"))]},
                            {"configurable": {"thread_id": thread}})
    seen = set(recording.handler.chains)
    assert recording.handler.chains[0] == "care_plan"
    assert {"route", "fan_out", "ack", "triage", "agent", "tools"} <= seen
    # The run carries the adapter's metadata and LangGraph's thread id, so a trace UI groups
    # one conversation together.
    assert any(m.get("app") == "test" and m.get("thread_id") == thread for m in recording.handler.metadata)
    tracer.flush()
    assert recording.flushed


def test_no_tracer_leaves_the_graph_as_it_is():
    graph = object()
    assert traced(graph, NoTracer()) is graph
