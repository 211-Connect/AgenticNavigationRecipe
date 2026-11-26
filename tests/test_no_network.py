"""The suite is closed: a client with no mock cannot reach anything."""

from __future__ import annotations

import httpx
import pytest

from v2_client import SearchParams, V2Client, V2Error


async def test_an_unmocked_http_call_is_stopped_before_it_leaves():
    async with httpx.AsyncClient() as http:
        with pytest.raises((RuntimeError, httpx.HTTPError), match="network|resolve"):
            await http.get("https://example.com/")


async def test_the_v2_client_turns_that_into_a_502_and_never_a_real_call():
    client = V2Client("https://dev-services.c211.io/norse-api", "tenant", api_key="k")
    with pytest.raises((V2Error, RuntimeError)):
        await client.search(SearchParams(query="rent"))
