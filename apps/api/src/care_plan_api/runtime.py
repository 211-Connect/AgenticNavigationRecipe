"""Wire the parts together: settings -> model + V2 client -> graph."""

from __future__ import annotations

from typing import Any

from v2_client import V2Client

from .geocode import mapbox_geocoder
from .graph import build_graph
from .models import build_model
from .offline import offline_http
from .settings import Settings, get_settings
from .systemone import build_decider
from .tracing import Tracer, build_tracer, traced

OFFLINE_TENANT = "00000000-0000-4000-8000-000000000000"


def build_v2_client(settings: Settings) -> V2Client:
    if settings.demo_offline:
        return V2Client(
            "https://offline.invalid", settings.v2_tenant_id or OFFLINE_TENANT,
            locale=settings.v2_locale, http=offline_http(),
        )
    missing = [
        name for name, value in (("V2_TENANT_ID", settings.v2_tenant_id), ("V2_API_KEY", settings.v2_api_key))
        if not value
    ]
    if missing:
        raise RuntimeError(f"{' and '.join(missing)} not set. Fill .env, or run with DEMO_OFFLINE=1.")
    return V2Client(
        settings.v2_base_url, settings.v2_tenant_id, api_key=settings.v2_api_key,
        locale=settings.v2_locale,
    )


def build_agent(settings: Settings | None = None, checkpointer: Any = None, tracer: Tracer | None = None):
    """The graph, traced when a tracer is configured (see tracing.py)."""
    settings = settings or get_settings()
    geocoder = mapbox_geocoder(settings.mapbox_api_key) if settings.mapbox_api_key and not settings.demo_offline else None
    graph = build_graph(build_model(settings), build_v2_client(settings), settings, checkpointer, geocoder,
                        decider=build_decider(settings))
    return traced(graph, tracer or build_tracer(settings))
