"""Full records for the services the agent lists: one batch call, only those, never fatal."""

from __future__ import annotations

import json

import httpx
import respx

from care_plan_api.offline import replay
from care_plan_api.plan_ops import details_from_record
from v2_client import ResourceRecord, V2Client

from .conftest import BASE_URL, TENANT
from .support import Session, user_text

#: The shape `POST /resource/batch` answers per id (Norse-API TransformedResource), trimmed.
RECORD = {
    "_id": "sal-1",
    "serviceAtLocationId": "sal-1",
    "addresses": [
        {"address_1": "1 Mailing St", "city": "Elsewhere", "stateProvince": "WA", "postalCode": "98000",
         "rank": 1, "type": "mailing"},
        {"address_1": "350 Example Drive", "address_2": None, "city": "Pullman", "stateProvince": "WA",
         "postalCode": "99163", "rank": 1, "type": "physical"},
    ],
    "email": "food@example.org",
    "website": "https://example.org/food",
    "organizationName": "Example Action Center",
    "organizationUrl": None,
    "locationName": "Example Action Center",
    "lastAssuredDate": "2026-09-01T00:00:00",
    "attribution": "Washington 211",
    "phoneNumbers": [{"number": "(509) 555-0100", "rank": 0, "type": "voice"}],
    "serviceArea": {"type": "Polygon", "coordinates": [], "description": ["Whitman County"]},
    "translation": {
        "serviceName": "Food Bank",
        "serviceDescription": "Free groceries for anyone in need.",
        "hours": "Tu 1-4pm, W 2-6pm",
        "eligibilities": "None.",
        "fees": "n/a",
        "applicationProcess": "Walk in.",
        "requiredDocuments": ["Photo ID", {"name": "Proof of address"}],
        "languages": ["English", "Spanish"],
        "taxonomies": [{"code": "BD-1800.2000", "name": "Food Pantries"}],
        "phoneNumbers": [
            {"number": "(509) 555-0100", "rank": 0, "type": "voice"},
            {"number": "(509) 555-0101", "rank": 1, "type": "fax", "description": "Office"},
        ],
        "contacts": [{"name": "Ada", "title": "Coordinator", "email": "ada@example.org", "phones": []}],
        "alert": None,
    },
}


def test_a_record_reads_like_norses_resource_page():
    d = details_from_record(ResourceRecord.model_validate(RECORD), "https://211.example/search/sal-1")
    assert d.service_name == "Food Bank"
    assert d.description == "Free groceries for anyone in need."
    assert d.hours == "Tu 1-4pm, W 2-6pm"
    assert d.eligibility == "None."
    assert d.fees is None  # "n/a" says nothing
    assert d.required_documents == ["Photo ID", "Proof of address"]
    assert d.languages == ["English", "Spanish"]
    assert [(p.number, p.type) for p in d.phones] == [("(509) 555-0100", "voice"), ("(509) 555-0101", "fax")]
    assert d.address == "350 Example Drive, Pullman, WA 99163"  # the physical address, not the mailing one
    assert d.service_area == "Whitman County"
    assert d.categories == ["Food Pantries"]
    assert d.contacts[0].name == "Ada" and d.contacts[0].email == "ada@example.org"
    assert d.page_url == "https://211.example/search/sal-1"


async def test_the_batch_call_posts_the_ids_with_tenant_and_language_headers():
    with respx.mock() as router:
        route = router.post(f"{BASE_URL}/resource/batch").mock(
            return_value=httpx.Response(200, json={"data": {"sal-1": RECORD}, "errors": [], "meta": {}})
        )
        async with httpx.AsyncClient() as http:
            batch = await V2Client(BASE_URL, TENANT, api_key="k", http=http).resources(["sal-1", "sal-1", ""])
    request = route.calls.last.request
    assert json.loads(request.content) == {"ids": ["sal-1"]}
    assert request.headers["x-tenant-id"] == TENANT
    assert request.headers["accept-language"] == "en"
    assert request.headers["x-api-key"] == "k"
    assert f"tenant_id={TENANT}" in str(request.url)
    assert batch.data["sal-1"].translation["serviceName"] == "Food Bank"


async def test_only_the_listed_services_are_fetched_in_one_call(v2_mock):
    s = Session()
    await s.say(user_text("veteran"))
    (call,) = s.calls("resource_details")
    assert call["status"] == 200
    need = s.plan.need(s.plan.focus)
    listed = set(need.shown) | set(need.nearby)
    assert listed
    batch = [c.request for c in v2_mock.calls if c.request.url.path.endswith("/resource/batch")]
    assert len(batch) == 1
    sent = json.loads(batch[0].content)["ids"]
    by_id = {c.id: c for c in need.candidates}
    assert set(sent) == {by_id[i].service_at_location_id or i for i in listed}
    for c in need.candidates:
        assert (c.details is not None) == (c.id in listed), c.id
    assert all(by_id[i].details.description for i in listed)


async def test_a_failed_fetch_still_shows_the_cards(fixtures):
    with respx.mock(assert_all_called=False) as router:
        router.post(url__regex=r".*/resource/batch.*").mock(return_value=httpx.Response(503))
        router.route(host="v2.test").mock(side_effect=replay(fixtures, strict=True))
        s = Session()
        await s.say(user_text("veteran"))
    (call,) = s.calls("resource_details")
    assert call["status"] == 502
    need = s.plan.need(s.plan.focus)
    assert need.shown and all(c.details is None for c in need.candidates)
