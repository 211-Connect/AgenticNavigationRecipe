"""Helpers shared by the agent tests."""

from __future__ import annotations

import uuid
from typing import Any

import httpx
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.types import Command

from care_plan_api.graph import build_graph
from care_plan_api.models import ScriptedModel, load_scenarios
from care_plan_api.settings import Settings
from sune import CarePlan
from v2_client import V2Client

BASE_URL = "https://v2.test/norse-api"
TENANT = "bad518d2-c4f3-4e41-9692-17b48f2f384e"
SCENARIOS = load_scenarios()


class CountingModel(ScriptedModel):
    """The scripted model, counting its calls: a tap must cost none."""

    def __init__(self, scenarios=None):
        super().__init__(scenarios)
        self.acks = 0
        self.reads = 0
        self.replies = 0

    async def ack(self, last_text, config):
        self.acks += 1
        return await super().ack(last_text, config)

    async def read(self, transcript, plan, config):
        self.reads += 1
        return await super().read(transcript, plan, config)

    async def reply(self, context, last_text, config):
        self.replies += 1
        return await super().reply(context, last_text, config)


class Session:
    """One conversation with the graph, run the way the command line runs it."""

    def __init__(self, model: ScriptedModel | None = None, **settings: Any):
        self.model = model or CountingModel()
        self.http = httpx.AsyncClient()
        self.v2 = V2Client(BASE_URL, TENANT, api_key="test-key", http=self.http)
        self.settings = Settings(_env_file=None, demo_offline=True, **settings)
        self.graph = build_graph(self.model, self.v2, self.settings)
        self.config = {"configurable": {"thread_id": str(uuid.uuid4())}}
        self.result: dict[str, Any] = {}

    async def say(self, text: str, **state: Any) -> dict[str, Any]:
        self.result = await self.graph.ainvoke(
            {"messages": [HumanMessage(content=text)], **state}, self.config
        )
        return self.result

    async def answer(self, **answer: Any) -> dict[str, Any]:
        self.result = await self.graph.ainvoke(Command(resume=answer), self.config)
        return self.result

    async def act(self, **action: Any) -> dict[str, Any]:
        self.result = await self.graph.ainvoke({"actions": [action]}, self.config)
        return self.result

    async def question(self) -> dict[str, Any] | None:
        snapshot = await self.graph.aget_state(self.config)
        for task in snapshot.tasks:
            for item in task.interrupts:
                return item.value
        return None

    @property
    def plan(self) -> CarePlan:
        return CarePlan.model_validate(self.result["care_plan"])

    def tool_calls(self, name: str | None = None) -> list[dict[str, Any]]:
        calls = [
            call
            for message in self.result.get("messages", [])
            if isinstance(message, AIMessage)
            for call in message.tool_calls
        ]
        return [c for c in calls if name is None or c["name"] == name]

    def replies(self) -> list[str]:
        return [
            str(m.content)
            for m in self.result.get("messages", [])
            if isinstance(m, AIMessage) and m.content
        ]

    def calls(self, purpose: str | None = None) -> list[dict[str, Any]]:
        return [c for c in self.result.get("v2_calls", []) if purpose in (None, c["purpose"])]


def user_text(scenario: str) -> str:
    return SCENARIOS[scenario]["turns"][0]["user"]
