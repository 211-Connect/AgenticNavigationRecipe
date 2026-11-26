"""The model behind the agent: OpenRouter for real runs, a scripted one for tests.

Both do two things. `read` turns the conversation into a `CarePlanUpdate` (structured
output through the needs tool). `reply` writes one or two sentences. Everything else in the
agent is plain code, so behaviour around safety is the same on every model.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from pathlib import Path
from typing import Any, Protocol

from langchain_core.callbacks.manager import adispatch_custom_event
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_core.runnables import RunnableConfig

from sune import TOOL_NAME, CarePlan, CarePlanUpdate, GroupQuery, care_plan_tool, catalogue_text

from .offline import fixtures_dir
from .prompts import READ_PROMPT, REPLY_PROMPT
from .settings import Settings


class PlanModel(Protocol):
    async def read(
        self, transcript: list[BaseMessage], plan: CarePlan, config: RunnableConfig
    ) -> CarePlanUpdate: ...

    async def reply(self, context: str, last_text: str, config: RunnableConfig) -> AIMessage: ...


def _quiet(config: RunnableConfig) -> RunnableConfig:
    """Keep a model call out of the AG-UI stream: the Read step is not chat."""
    metadata = {**(config.get("metadata") or {}), "emit-messages": False, "emit-tool-calls": False}
    return {**config, "metadata": metadata}


class OpenRouterModel:
    """OpenRouter through LangChain's OpenAI-compatible chat model."""

    def __init__(self, settings: Settings, http_client: Any = None):
        """`http_client` is an httpx.AsyncClient; tests pass one that never leaves the process."""
        from langchain_openai import ChatOpenAI

        if not settings.openrouter_api_key:
            raise RuntimeError("OPENROUTER_API_KEY is not set (or run with DEMO_OFFLINE=1)")
        common: dict[str, Any] = {
            **({"http_async_client": http_client} if http_client is not None else {}),
            "model": settings.openrouter_model,
            "api_key": settings.openrouter_api_key,
            "base_url": settings.openrouter_base_url,
            # Conversation text reaches OpenRouter and the provider it routes to, so ask
            # for providers that do not collect it.
            "extra_body": {"provider": {"data_collection": "deny"}},
        }
        self._reader = ChatOpenAI(temperature=0, streaming=False, **common).bind_tools(
            [care_plan_tool()], tool_choice=TOOL_NAME
        )
        self._writer = ChatOpenAI(temperature=0.3, streaming=True, **common)
        self._system = READ_PROMPT.format(catalogue=catalogue_text())

    async def read(
        self, transcript: list[BaseMessage], plan: CarePlan, config: RunnableConfig
    ) -> CarePlanUpdate:
        message = await self._reader.ainvoke(
            [SystemMessage(self._system), *transcript], config=_quiet(config)
        )
        calls = getattr(message, "tool_calls", None) or []
        if not calls:
            return CarePlanUpdate()
        try:
            return CarePlanUpdate.model_validate(calls[0]["args"])
        except ValueError:
            return CarePlanUpdate()

    async def reply(self, context: str, last_text: str, config: RunnableConfig) -> AIMessage:
        message = await self._writer.ainvoke(
            [SystemMessage(REPLY_PROMPT.format(context=context)), HumanMessage(last_text)],
            config=config,
        )
        return AIMessage(content=str(message.content), id=message.id)


def load_scenarios(directory: Path | None = None) -> dict[str, dict[str, Any]]:
    root = (directory or fixtures_dir()) / "scenarios"
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in sorted(root.glob("*.json"))}


class ScriptedModel:
    """Answers from fixtures/scenarios: the same words in always give the same update out."""

    def __init__(self, scenarios: dict[str, dict[str, Any]] | None = None, reply_delay: float = 0):
        self._reply_delay = reply_delay
        self._turns: dict[str, dict[str, Any]] = {}
        for scenario in (scenarios if scenarios is not None else load_scenarios()).values():
            for turn in scenario["turns"]:
                self._turns[self._key(turn["user"])] = turn

    @staticmethod
    def _key(text: str) -> str:
        return " ".join(text.lower().split())

    async def read(
        self, transcript: list[BaseMessage], plan: CarePlan, config: RunnableConfig
    ) -> CarePlanUpdate:
        text = next((str(m.content) for m in reversed(transcript) if m.type == "human"), "")
        turn = self._turns.get(self._key(text))
        if turn is None:
            # Not confident about anything: only a query goes, and V2's question asks.
            return CarePlanUpdate(search_queries=[GroupQuery(urgency="U-X", query="general help")])
        return CarePlanUpdate.model_validate(turn["read"])

    async def reply(self, context: str, last_text: str, config: RunnableConfig) -> AIMessage:
        turn = self._turns.get(self._key(last_text))
        text = (turn or {}).get("reply") or "Here is what I found. Tap a card to add it to your plan."
        message_id = f"reply-{uuid.uuid4()}"
        if self._reply_delay:
            await asyncio.sleep(self._reply_delay)
        # A scripted reply does not stream, so it is emitted as one AG-UI text message.
        await adispatch_custom_event(
            "manually_emit_message", {"message_id": message_id, "message": text}, config=config
        )
        return AIMessage(content=text, id=message_id)


def build_model(settings: Settings) -> PlanModel:
    if settings.demo_offline:
        return ScriptedModel(reply_delay=settings.offline_reply_delay_ms / 1000)
    return OpenRouterModel(settings)
