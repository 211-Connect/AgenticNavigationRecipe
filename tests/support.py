"""Helpers shared by the agent tests."""

from __future__ import annotations

import uuid
from typing import Any

import httpx
from langchain_core.messages import AIMessage, HumanMessage

from care_plan_api.graph import build_graph
from care_plan_api.models import ScriptedModel, load_scenarios
from care_plan_api.settings import Settings
from sune import CarePlan
from v2_client import V2Client

BASE_URL = "https://v2.test/norse-api"
TENANT = "bad518d2-c4f3-4e41-9692-17b48f2f384e"
SCENARIOS = load_scenarios()


class CountingModel(ScriptedModel):
    """The scripted model, counting its calls: a card tap must cost none."""

    def __init__(self, scenarios=None):
        super().__init__(scenarios)
        self.acks = 0
        self.steps = 0
        self.seen: list = []

    async def ack(self, last_text, config, about=None):
        self.acks += 1
        return await super().ack(last_text, config, about)

    async def agent_step(self, step, config):
        self.steps += 1
        self.seen.append(step)
        return await super().agent_step(step, config)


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

    async def tap(self, *taps: dict[str, Any], **state: Any) -> dict[str, Any]:
        """Taps held on the page, sent as the next run's input."""
        self.result = await self.graph.ainvoke({"taps": list(taps), **state}, self.config)
        return self.result

    async def tap_emergency(self, value: str | None = None) -> dict[str, Any]:
        question = (await self.state())["triage_question"]
        tap = {"kind": "emergency", "question_id": question["id"]}
        return await self.tap({**tap, "picked": [value]} if value else {**tap, "skipped": True})

    async def tap_followup(self, *values: str) -> dict[str, Any]:
        followups = (await self.state())["followups"]
        qid = next(q for q, item in followups.items() if values[0] in [c["value"] for c in item["choices"]])
        return await self.tap({"kind": "followup", "question_id": qid, "picked": list(values)})

    async def act(self, care_plan: dict[str, Any] | None = None, **action: Any) -> dict[str, Any]:
        """A card action. `care_plan`: the page's copy of the plan, sent with it, as AG-UI does."""
        state: dict[str, Any] = {"actions": [action]}
        if care_plan is not None:
            state["care_plan"] = care_plan
        self.result = await self.graph.ainvoke(state, self.config)
        return self.result

    async def next_need(self) -> dict[str, Any]:
        """The "Next need" button: closes the active need and starts the next one."""
        return await self.act(type="next_need")

    async def skip_place(self) -> dict[str, Any]:
        """"Search without a place" on the place question."""
        return await self.act(type="skip_place")

    async def state(self) -> dict[str, Any]:
        return (await self.graph.aget_state(self.config)).values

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


#: A care plan where the person chose not to give a place: no place question, no region.
NO_PLACE = {"place_declined": True}


def user_text(scenario: str) -> str:
    return SCENARIOS[scenario]["turns"][0]["user"]


def script(text: str, *steps: list[dict[str, Any]]) -> CountingModel:
    """A scripted model that plays these steps for these words (which need V2 fixtures)."""
    return CountingModel({"test": {"turns": [{"user": text, "steps": list(steps)}]}})


def call(name: str, **args: Any) -> dict[str, Any]:
    return {"name": name, "args": args}
