"""Home states come from the tenant's own data unless V2_HOME_STATES names them."""

from __future__ import annotations

import json
import uuid
from urllib.parse import parse_qsl, urlsplit

import httpx
import respx
from langchain_core.messages import HumanMessage

from care_plan_api.graph import build_graph
from care_plan_api.offline import fixtures_dir, replay
from care_plan_api.plan_ops import states_of_hits
from care_plan_api.settings import Settings
from v2_client import Hit, V2Client

from .support import BASE_URL, TENANT, call, script, user_text


def hit(state: str | None, i: int) -> Hit:
    address = {"address_1": "1 Main St", "city": "X", "state": state} if state else None
    return Hit.model_validate({"_id": f"h{i}", "_source": {"location": {"physical_address": address}}})


def test_the_states_most_of_the_tenants_services_are_in():
    hits = [hit("WA", i) for i in range(18)] + [hit("OR", 20 + i) for i in range(5)] + [hit("ID", 30)] + [hit(None, 40)]
    assert states_of_hits(hits) == ("WA", "OR")  # ID is 1 in 24: a neighbour, not home
    assert states_of_hits([hit("WA", 1), hit("WA", 2)]) == ()  # too few to tell


def probe_body(states: list[str]) -> dict:
    hits = [{"_id": f"p{i}", "_source": {"location": {"physical_address": {"address_1": "1 Main", "city": "X", "state": s}}}}
            for i, s in enumerate(states)]
    return {"search": {"hits": {"total": {"value": len(hits)}, "hits": hits}},
            "clarification": {"questions": []}, "intent": {"needs": []}}


async def test_a_county_two_states_share_is_the_tenants_before_any_search(fixtures):
    # "We will cross state boundaries": the tenant's states are a bias and a tie-break, never
    # a filter. Here nothing has been searched yet, so only the tenant can settle King County.
    words = user_text("wic")
    model = script(words, [call("update_case", needs=[{"code": "N-FOD-02", "urgency": "U-X"}]),
                           call("find_place", words="King County")],
                   [call("present_plan", message="Here is where I will look.")])
    lookup = json.loads((fixtures_dir() / "regions" / "king_county_lookup.json").read_text())
    with respx.mock(assert_all_called=False) as router:
        probe = router.get(url__regex=r".*/v2/search\?query=help&clarify=never&limit=50.*").mock(
            return_value=httpx.Response(200, json=probe_body(["WA"] * 12)))
        regions = router.get(url__regex=r".*/v1/internal/regions\?.*").mock(
            return_value=httpx.Response(200, json=lookup["body"]))
        router.route(host="v2.test").mock(side_effect=replay(fixtures, strict=True))
        async with httpx.AsyncClient() as http:
            v2 = V2Client(BASE_URL, TENANT, api_key="test-key", http=http)
            graph = build_graph(model, v2, Settings(_env_file=None, demo_offline=False))
            config = {"configurable": {"thread_id": str(uuid.uuid4())}}
            result = await graph.ainvoke({"messages": [HumanMessage(content=words)]}, config)
            # A second conversation reuses what the first learned: one probe per process.
            await graph.ainvoke({"messages": [HumanMessage(content=words)]},
                                {"configurable": {"thread_id": str(uuid.uuid4())}})
    assert result["care_plan"]["place"]["region"] == ["county:53033"]
    assert probe.call_count == 1
    assert all(dict(parse_qsl(urlsplit(str(c.request.url)).query)).get("states") == "WA" for c in regions.calls)
    assert [c["purpose"] for c in result["v2_calls"]].count("tenant_states") == 1


async def test_configured_home_states_skip_the_probe(fixtures):
    words = user_text("wic")
    model = script(words, [call("update_case", needs=[{"code": "N-FOD-02", "urgency": "U-X"}]),
                           call("find_place", words="King County")],
                   [call("present_plan", message="Here is where I will look.")])
    lookup = json.loads((fixtures_dir() / "regions" / "king_county_lookup.json").read_text())
    with respx.mock(assert_all_called=False) as router:
        probe = router.get(url__regex=r".*/v2/search\?query=help&clarify=never&limit=50.*").mock(
            return_value=httpx.Response(200, json=probe_body(["TX"] * 12)))
        router.get(url__regex=r".*/v1/internal/regions\?.*").mock(return_value=httpx.Response(200, json=lookup["body"]))
        router.route(host="v2.test").mock(side_effect=replay(fixtures, strict=True))
        async with httpx.AsyncClient() as http:
            v2 = V2Client(BASE_URL, TENANT, api_key="test-key", http=http)
            graph = build_graph(model, v2, Settings(_env_file=None, demo_offline=False, v2_home_states="WA"))
            result = await graph.ainvoke({"messages": [HumanMessage(content=words)]},
                                         {"configurable": {"thread_id": str(uuid.uuid4())}})
    assert probe.call_count == 0
    assert result["care_plan"]["place"]["region"] == ["county:53033"]
