"""The agent server: one AG-UI endpoint, `POST /agent`.

It holds the V2 and OpenRouter keys. Any AG-UI client can call it; the demo's Next.js server
forwards to it from /api/copilotkit, so the browser never sees a key and needs no CORS.
"""

from __future__ import annotations

from ag_ui_langgraph import LangGraphAgent, add_langgraph_fastapi_endpoint
from fastapi import FastAPI

from .runtime import build_agent
from .settings import get_settings

AGENT_NAME = "care_plan"


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="V2 care plan demo: agent server")
    agent = LangGraphAgent(
        name=AGENT_NAME,
        description="Fills a SUNE care plan from a conversation and searches V2.",
        graph=build_agent(settings),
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
        }

    return app


app = create_app()
