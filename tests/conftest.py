"""Shared test setup. Everything here runs with no keys and no network."""

from __future__ import annotations

import httpx
import pytest
import respx

from care_plan_api.offline import load_fixtures, replay
from v2_client import V2Client

BASE_URL = "https://v2.test/norse-api"
TENANT = "bad518d2-c4f3-4e41-9692-17b48f2f384e"


@pytest.fixture(scope="session")
def fixtures() -> dict:
    return load_fixtures()


@pytest.fixture
def v2_mock(fixtures):
    """Every V2 call replays a recorded answer; a call with no fixture fails the test."""
    with respx.mock(assert_all_called=False) as router:
        router.route(host="v2.test").mock(side_effect=replay(fixtures, strict=True))
        yield router


@pytest.fixture
async def client(v2_mock):
    http = httpx.AsyncClient()
    yield V2Client(BASE_URL, TENANT, api_key="test-key", http=http)
    await http.aclose()


def urls(router) -> list[str]:
    return [str(call.request.url) for call in router.calls]
