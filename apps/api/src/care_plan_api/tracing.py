"""Optional tracing of agent runs, behind one small adapter.

Off unless configured: a fresh clone runs with no tracing account. A tracer is anything with
`callbacks()`, `metadata()` and `flush()`. Its callbacks are bound to the compiled graph, so
every run (the AG-UI endpoint and the command line alike) and every model and node inside it is
traced, with no change to the graph.

    TRACING=           auto: LangSmith when LANGSMITH_TRACING=true and LANGSMITH_API_KEY are set
    TRACING=none       never trace
    TRACING=langsmith  LangSmith (needs LANGSMITH_API_KEY)

To use another framework, write a class with the three methods (most frameworks ship a
LangChain callback handler, which is all `callbacks()` returns) and add a factory for it to
`TRACERS`. Nothing else changes.

A trace holds the conversation: what the person said about their situation, the case notes and
the services found. Send it only to an account you are allowed to keep that in.
"""

from __future__ import annotations

import logging
from typing import Any, Callable, Protocol

from langchain_core.callbacks import BaseCallbackHandler

from .settings import Settings

log = logging.getLogger(__name__)

APP_NAME = "v2-care-plan-demo"
#: The name of each run's root in a trace UI (LangGraph's own is "LangGraph").
RUN_NAME = "care_plan"


class Tracer(Protocol):
    #: Shown in /health and the logs.
    name: str

    def callbacks(self) -> list[BaseCallbackHandler]:
        """LangChain callback handlers bound to every run."""
        ...

    def metadata(self) -> dict[str, Any]:
        """Added to every run's metadata (the thread id is already there, from LangGraph)."""
        ...

    def flush(self) -> None:
        """Send what is buffered. Called when the server stops and when the CLI ends."""
        ...


class NoTracer:
    name = "none"

    def callbacks(self) -> list[BaseCallbackHandler]:
        return []

    def metadata(self) -> dict[str, Any]:
        return {}

    def flush(self) -> None:
        return None


class LangSmithTracer:
    """LangSmith (https://docs.smith.langchain.com).

    Runs go to the agent named by LANGSMITH_AGENT_ID and LANGSMITH_AGENT_ENVIRONMENT when both
    are set (LangSmith resolves that address to the environment's project), else to
    LANGSMITH_PROJECT, else to a project named after this app. Never both: LangSmith rejects
    a run that names a project and an address.
    """

    name = "langsmith"

    def __init__(self, settings: Settings):
        import langsmith
        from langchain_core.tracers.langchain import LangChainTracer

        self._client = langsmith.Client(
            api_url=settings.langsmith_endpoint or None, api_key=settings.langsmith_api_key
        )
        self.environment = settings.langsmith_agent_environment or None
        if settings.langsmith_agent_id and self.environment:
            self.destination = f"agent {settings.langsmith_agent_id} ({self.environment})"
            target: dict[str, Any] = {
                "address": langsmith.agent_address(settings.langsmith_agent_id, self.environment)
            }
        else:
            project = settings.langsmith_project or APP_NAME
            self.destination = f"project {project}"
            target = {"project_name": project}
        self._tracer = LangChainTracer(client=self._client, tags=[APP_NAME], **target)
        self._model = "scripted" if settings.demo_offline else settings.openrouter_model

    def callbacks(self) -> list[BaseCallbackHandler]:
        return [self._tracer]

    def metadata(self) -> dict[str, Any]:
        return {"app": APP_NAME, "model": self._model,
                **({"environment": self.environment} if self.environment else {})}

    def flush(self) -> None:
        try:
            self._tracer.wait_for_futures()
            self._client.flush()
        except Exception:  # noqa: BLE001 - a lost trace must never cost the run
            log.warning("LangSmith: could not send the last traces", exc_info=True)


def _langsmith(settings: Settings) -> Tracer | None:
    if not settings.langsmith_api_key:
        log.warning("Tracing with LangSmith needs LANGSMITH_API_KEY; running without traces.")
        return None
    return LangSmithTracer(settings)


#: Every tracer the TRACING setting can name. Add yours here.
TRACERS: dict[str, Callable[[Settings], Tracer | None]] = {
    "langsmith": _langsmith,
}


def build_tracer(settings: Settings) -> Tracer:
    """The tracer the settings ask for, or none. Never raises: a bad setting means no traces."""
    choice = (settings.tracing or "").strip().lower()
    if choice in ("none", "off", "false", "0"):
        return NoTracer()
    if not choice:
        # Auto: LangSmith's own switch, and not for the scripted offline runs (tests and
        # browser tests), which would fill the project with fixtures.
        if not (settings.langsmith_tracing and settings.langsmith_api_key) or settings.demo_offline:
            return NoTracer()
        choice = "langsmith"
    factory = TRACERS.get(choice)
    if factory is None:
        log.warning("TRACING=%s is not one of %s; running without traces.", choice, ", ".join(TRACERS))
        return NoTracer()
    try:
        tracer = factory(settings)
    except Exception:  # noqa: BLE001
        log.warning("Tracing with %s could not start; running without traces.", choice, exc_info=True)
        return NoTracer()
    if tracer is None:
        return NoTracer()
    log.info("Tracing agent runs with %s%s", tracer.name,
             f" to {tracer.destination}" if getattr(tracer, "destination", None) else "")
    return tracer


def traced(graph: Any, tracer: Tracer) -> Any:
    """The compiled graph with the tracer bound. A compiled LangGraph stays one: `with_config`
    returns a copy of it, so AG-UI and the CLI use it as before."""
    callbacks = tracer.callbacks()
    if not callbacks:
        return graph
    return graph.with_config(callbacks=callbacks, metadata=tracer.metadata(), run_name=RUN_NAME)
