"""Shared test setup. Everything here runs with no keys and no network."""

from __future__ import annotations

import socket

import httpx
import pytest
import respx

from care_plan_api.offline import load_fixtures, replay
from v2_client import V2Client

BASE_URL = "https://v2.test/norse-api"
TENANT = "bad518d2-c4f3-4e41-9692-17b48f2f384e"


LOCAL = {"127.0.0.1", "::1", "localhost"}


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """No test may reach the network. A mock that misses fails loudly instead of sending.

    Found the hard way: a respx route did not intercept the OpenAI client, and a request
    with a fake key went out to OpenRouter. Clients now get their transport passed in, and
    this guard catches anything that still tries.
    """
    connect = socket.socket.connect
    getaddrinfo = socket.getaddrinfo

    def guarded_connect(self, address, *args, **kwargs):
        host = address[0] if isinstance(address, tuple) else None
        if host is not None and host not in LOCAL:
            raise RuntimeError(f"a test tried to reach the network: {address}")
        return connect(self, address, *args, **kwargs)

    def guarded_getaddrinfo(host, *args, **kwargs):
        if host not in LOCAL and host is not None:
            raise RuntimeError(f"a test tried to resolve a host: {host}")
        return getaddrinfo(host, *args, **kwargs)

    monkeypatch.setattr(socket.socket, "connect", guarded_connect)
    monkeypatch.setattr(socket, "getaddrinfo", guarded_getaddrinfo)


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
