"""The model behind the agent: OpenRouter for real runs, a scripted one for tests.

Both do two things. `ack` streams one or two short sentences the moment a message arrives.
`agent_step` is one step of the tool loop: it returns an AIMessage whose tool calls code then
runs. Everything around safety is plain code, so it is the same on every model.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from langchain_core.callbacks.manager import adispatch_custom_event
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_core.runnables import RunnableConfig
from sune import case_tool, catalogue_text

from .agent_tools import agent_tools
from .offline import fixtures_dir
from .prompts import ACK_MAX_TOKENS, ACK_PROMPT, AGENT_PROMPT
from .settings import Settings

log = logging.getLogger(__name__)


#: Ask for providers that answer fast. A preference, not a filter: a busy hour never fails a
#: call. Seconds, at the 90th percentile of the provider's last 5 minutes.
PREFERRED_MAX_LATENCY = {"p90": 2.5}

#: At most this many listed providers are tried after a slow first try.
MAX_PROVIDER_RETRIES = 2

#: OpenRouter's automatic prompt caching (5 minutes by default).
CACHE_CONTROL = {"type": "ephemeral"}

#: What a scripted ack says when its scenario has none.
CANNED_ACK = "Thank you for telling me. I am looking for help for you now."


@dataclass
class AgentStep:
    """What one step of the loop sees. A real model reads `messages`; the scripted one keys
    on `last_text` or `taps` and `step`, so the same scenario always plays the same way."""

    #: The conversation, then the notes for this step, then this turn's tool calls and results.
    messages: list[BaseMessage]
    last_text: str
    #: The values the person tapped, when this run was started by taps.
    taps: list[str] = field(default_factory=list)
    #: 0 for the first step of this run.
    step: int = 0
    #: The active need, so one answer ("98101") can play differently in two scenarios.
    focus: str | None = None
    #: What started a run with no new words, and the active need: `next:N-WRK-01` after
    #: "Next need", `skip_place:N-FOD-02` after "Search without a place".
    trigger: str | None = None


class PlanModel(Protocol):
    async def ack(self, last_text: str, config: RunnableConfig, about: str | None = None) -> AIMessage: ...

    async def agent_step(self, step: AgentStep, config: RunnableConfig) -> AIMessage: ...


def _quiet(config: RunnableConfig) -> RunnableConfig:
    """Keep a model call out of the AG-UI stream: the agent's tool calls are not chat."""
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
        }
        # One model name on every call: a :nitro suffix or a fixed provider.order would break
        # OpenRouter's sticky routing, and with it the warm prompt cache.
        # tool_choice "required": every step is a tool call, and present_plan ends the turn.
        self._agent = ChatOpenAI(temperature=0.2, streaming=False, **common).bind_tools(
            [case_tool(), *agent_tools()], tool_choice="required"
        )
        self._acker = ChatOpenAI(temperature=0.3, streaming=True, **common)
        self._system = AGENT_PROMPT.format(catalogue=catalogue_text())
        self._providers = [p.strip() for p in settings.openrouter_providers.split(",") if p.strip()]
        self._timeout = settings.model_step_timeout_s

    @staticmethod
    def _body(config: RunnableConfig) -> dict[str, Any]:
        """The OpenRouter fields sent on every call."""
        body: dict[str, Any] = {
            # Conversation text reaches OpenRouter and the provider it routes to, so ask
            # for providers that do not collect it. That leaves fewer providers; it stays.
            "provider": {"data_collection": "deny", "preferred_max_latency": PREFERRED_MAX_LATENCY},
            # Anthropic models are cached only when asked: one top-level marker, and
            # OpenRouter puts the breakpoint on the last cacheable block. Providers that
            # cache on their own ignore it.
            "cache_control": CACHE_CONTROL,
        }
        thread = (config.get("configurable") or {}).get("thread_id")
        if thread:
            # The sticky routing key: every call in a conversation goes to the provider that
            # holds its warm prompt cache.
            body["session_id"] = str(thread)[:256]
        return body

    async def ack(self, last_text: str, config: RunnableConfig, about: str | None = None) -> AIMessage:
        # The cap goes in the body as OpenRouter's own max_tokens: langchain-openai would
        # rename a max_tokens setting to max_completion_tokens. Reasoning is off: on a
        # reasoning model it spent the whole cap thinking and the ack came back empty, and
        # it delays the first word, which is the point of the ack.
        body = {**self._body(config), "max_tokens": ACK_MAX_TOKENS, "reasoning": {"enabled": False}}
        message = await self._acker.bind(extra_body=body).ainvoke(
            [SystemMessage(ACK_PROMPT), HumanMessage(last_text),
             *([HumanMessage(f"[Note from the system, not from the person] {about}")] if about else [])],
            config=config,
        )
        return AIMessage(content=str(message.content), id=message.id)

    def _attempts(self, config: RunnableConfig) -> list[dict[str, Any]]:
        """The bodies one agent step tries, in order. First the usual call, sticky to the
        conversation's provider (its prompt cache is warm there). Then, when that is slow, each
        listed provider by name, or else OpenRouter's fastest. A retry drops session_id: the
        sticky provider is the one that was slow."""
        first = self._body(config)
        loose = {k: v for k, v in first.items() if k != "session_id"}
        retries = [
            {**loose, "provider": {**first["provider"], "order": [p], "allow_fallbacks": False}}
            for p in self._providers[:MAX_PROVIDER_RETRIES]
        ] or [{**loose, "provider": {**first["provider"], "sort": "latency"}}]
        return [first, *retries]

    async def agent_step(self, step: AgentStep, config: RunnableConfig) -> AIMessage:
        messages = [SystemMessage(self._system), *step.messages]
        attempts = self._attempts(config)
        for i, body in enumerate(attempts):
            call = self._agent.bind(extra_body=body).ainvoke(messages, config=_quiet(config))
            if i == len(attempts) - 1:
                message = await call  # the last try waits as long as it takes
                break
            try:
                message = await asyncio.wait_for(call, self._timeout)
                break
            except Exception as error:  # noqa: BLE001 - slow or failed: the next provider
                log.warning("agent step try %d failed (%s); trying %s", i + 1,
                            type(error).__name__, attempts[i + 1]["provider"])
        return AIMessage(content=str(message.content or ""), tool_calls=getattr(message, "tool_calls", None) or [])


def load_scenarios(directory: Path | None = None) -> dict[str, dict[str, Any]]:
    root = (directory or fixtures_dir()) / "scenarios"
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in sorted(root.glob("*.json"))}


class ScriptedModel:
    """Plays fixtures/scenarios: the same words (or taps) in give the same tool calls out.

    A scenario turn is `{"user": text, "steps": [...]}`, `{"taps": [values], "steps": [...]}`,
    or `{"next": need_code, "steps": [...]}` (the run "Next need" starts, keyed by the need
    that becomes active; `skip_place` the same for "Search without a place"). Each step is a list of tool calls `{"name", "args"}`. Past the last
    step, or for words no scenario knows, the model asks what the person needs.
    """

    def __init__(
        self,
        scenarios: dict[str, dict[str, Any]] | None = None,
        reply_delay: float = 0,
        read_delay: float = 0,
    ):
        self._reply_delay = reply_delay
        self._read_delay = read_delay
        self._turns: dict[str, dict[str, Any]] = {}
        for scenario in (scenarios if scenarios is not None else load_scenarios()).values():
            for turn in scenario["turns"]:
                self._turns[self.key_of(turn)] = turn

    @staticmethod
    def _key(text: str) -> str:
        return " ".join(text.lower().split())

    @classmethod
    def key_of(cls, turn: dict[str, Any]) -> str:
        for trigger in ("next", "skip_place", "plan_done"):
            if trigger in turn:
                return f"{trigger}:{turn[trigger]}"
        if "taps" in turn:
            return "taps:" + ",".join(sorted(turn["taps"]))
        if turn.get("focus"):
            return f"{cls._key(turn['user'])}|{turn['focus']}"
        return cls._key(turn["user"])

    def turn_for(
        self, last_text: str, taps: list[str], trigger: str | None = None, focus: str | None = None
    ) -> dict[str, Any] | None:
        if trigger:
            return self._turns.get(trigger)
        if taps:
            return self._turns.get("taps:" + ",".join(sorted(taps)))
        key = self._key(last_text)
        return self._turns.get(f"{key}|{focus}") or self._turns.get(key)

    async def ack(self, last_text: str, config: RunnableConfig, about: str | None = None) -> AIMessage:
        turn = self._turns.get(self._key(last_text))
        text = (turn or {}).get("ack") or CANNED_ACK
        message_id = f"ack-{uuid.uuid4()}"
        await adispatch_custom_event(
            "manually_emit_message", {"message_id": message_id, "message": text}, config=config
        )
        return AIMessage(content=text, id=message_id)

    async def agent_step(self, step: AgentStep, config: RunnableConfig) -> AIMessage:
        turn = self.turn_for(step.last_text, step.taps, step.trigger, step.focus)
        closing = (step.trigger or "").startswith("plan_done")
        steps = (turn or {}).get("steps") or (CLOSING_STEPS if closing else UNSURE_STEPS)
        # The first step "reads"; the last one, present_plan, takes as long as a written reply.
        if step.step == 0 and self._read_delay:
            await asyncio.sleep(self._read_delay)
        calls = steps[step.step] if step.step < len(steps) else steps[-1]
        if any(c["name"] == "present_plan" for c in calls) and self._reply_delay:
            await asyncio.sleep(self._reply_delay)
        return AIMessage(
            content="",
            tool_calls=[
                {"id": f"call-{uuid.uuid4().hex[:8]}", "name": c["name"], "args": c["args"]}
                for c in calls
            ],
        )


#: What the scripted model says when the plan covers every need and its scenario has no closing.
CLOSING_STEPS: list[list[dict[str, Any]]] = [[{"name": "present_plan", "args": {
    "message": "Your plan is ready. The page can make it a PDF for you.", "service_ids": [],
}}]]

#: What the scripted model does with words it does not know: ask, then end the turn.
UNSURE_STEPS: list[list[dict[str, Any]]] = [
    [{"name": "ask_followups", "args": {"program": "\n".join([
        "root = FollowUps([q1], w)",
        'q1 = Question("What do you need help with most?", [c1, c2, c3, c4], false)',
        'c1 = Choice("Money for food", "food")',
        'c2 = Choice("Rent or housing", "housing")',
        'c3 = Choice("Bills like power or water", "utilities")',
        'c4 = Choice("A job", "job")',
        "w = OwnWords()",
    ])}}],
    [{"name": "present_plan", "args": {
        "message": "I want to find the right help. Tap what fits best, or tell me in your own words.",
        "service_ids": [],
    }}],
]


def build_model(settings: Settings) -> PlanModel:
    if settings.demo_offline:
        return ScriptedModel(
            reply_delay=settings.offline_reply_delay_ms / 1000,
            read_delay=settings.offline_read_delay_ms / 1000,
        )
    return OpenRouterModel(settings)
