"""The agent server: one AG-UI endpoint, `POST /agent`.

It holds the V2 and OpenRouter keys. Any AG-UI client can call it; the demo's Next.js server
forwards to it from /api/copilotkit, so the browser never sees a key and needs no CORS.
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from ag_ui_langgraph import LangGraphAgent, add_langgraph_fastapi_endpoint
from fastapi import FastAPI

from .runtime import build_agent
from .settings import get_settings
from .tracing import build_tracer

AGENT_NAME = "care_plan"


def create_app() -> FastAPI:
    settings = get_settings()
    tracer = build_tracer(settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        tracer.flush()  # the last traces go out before the process stops

    app = FastAPI(title="V2 care plan demo: agent server", lifespan=lifespan)
    agent = LangGraphAgent(
        name=AGENT_NAME,
        description="Fills a SUNE care plan from a conversation and searches V2.",
        graph=build_agent(settings, tracer=tracer),
    )
    add_langgraph_fastapi_endpoint(app, agent, "/agent")

    @app.get("/health")
    def health() -> dict[str, object]:
        return {
            "status": "ok",
            "agent": AGENT_NAME,
            "offline": settings.demo_offline,
            "model": "scripted" if settings.demo_offline else settings.openrouter_model,
            "v2_base_url": "offline fixtures" if settings.demo_offline else settings.v2_base_url,
            "tracing": tracer.name,
        }

    return app


app = create_app()
