"""Replay recorded V2 answers, with no network.

Used two ways: the tests mount `replay(strict=True)` on respx, and `DEMO_OFFLINE=1` gives
the agent server an httpx transport built on the same lookup, so the whole demo runs with no
keys. A fixture matches when its `request` equals the call's parameters, leaving out
`tenant_id` and `locale` (the fixtures are tenant-neutral).
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qsl, unquote, urlsplit

import httpx

IGNORED = {"tenant_id", "locale"}


def fixtures_dir() -> Path:
    env = os.environ.get("FIXTURES_DIR")
    if env:
        return Path(env)
    for parent in Path(__file__).resolve().parents:
        if (parent / "fixtures" / "v2").is_dir():
            return parent / "fixtures"
    raise FileNotFoundError("fixtures/ not found; set FIXTURES_DIR")


def load_fixtures(directory: Path | None = None) -> dict[str, dict[str, Any]]:
    root = (directory or fixtures_dir()) / "v2"
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in sorted(root.glob("*.json"))}


def load_region_fixtures(directory: Path | None = None) -> list[dict[str, Any]]:
    """The Regions API answers (fixtures/regions): matched on path and parameters."""
    root = (directory or fixtures_dir()) / "regions"
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted(root.glob("*.json"))]


def find_region(fixtures: list[dict[str, Any]], url: str) -> dict[str, Any] | None:
    path, wanted = unquote(urlsplit(url).path), params_of(url)
    return next((f for f in fixtures if path.endswith(f["path"]) and f["request"] == wanted), None)


def params_of(url: str) -> dict[str, str]:
    return {k: v for k, v in parse_qsl(urlsplit(url).query) if k not in IGNORED}


def find(fixtures: dict[str, dict[str, Any]], url: str) -> dict[str, Any] | None:
    wanted = params_of(url)
    is_pins = urlsplit(url).path.endswith("/pins")
    for name, fixture in fixtures.items():
        if (name == "pins") != is_pins:
            continue
        if fixture["request"] == wanted:
            return fixture
    return None


EMPTY_BODY: dict[str, Any] = {
    "search": {"hits": {"total": {"value": 0, "relation": "eq"}, "max_score": None, "hits": []}},
    "facets": [],
    "weak_match": True,
    "intent": {"query": None, "needs": [], "urgency": {"value": "U-X", "source": "default", "state": "drop"}},
    "clarification": {"rules_version": "offline", "questions": []},
    "model_version": None,
    "rules_version": "offline",
}


def record_of(source: dict[str, Any]) -> dict[str, Any]:
    """A resource record (`POST /resource/batch`) made from a recorded hit's `_source`, so
    the details view works offline. The recorded hits are all there is to go on."""
    service = source.get("service") or {}
    location = source.get("location") or {}
    physical = location.get("physical_address") or {}
    organization = source.get("organization") or {}
    sal = source.get("service_at_location_id") or source.get("id")
    return {
        "_id": sal,
        "serviceAtLocationId": sal,
        "displayName": source.get("name"),
        "organizationName": organization.get("name"),
        "locationName": location.get("name"),
        "email": source.get("email"),
        "website": source.get("url"),
        "attribution": source.get("attribution"),
        "phoneNumbers": [{"number": source["phone"], "rank": 1, "type": "voice"}] if source.get("phone") else [],
        "addresses": [{
            "address_1": physical.get("address_1"), "address_2": physical.get("address_2"),
            "city": physical.get("city"), "stateProvince": physical.get("state"),
            "postalCode": physical.get("postal_code"), "rank": 1, "type": "physical",
        }] if physical.get("address_1") else [],
        "translation": {
            "serviceName": service.get("name"),
            "serviceDescription": source.get("description") or service.get("description"),
            "hours": source.get("schedule"),
            "eligibilities": service.get("eligibility"),
            "applicationProcess": service.get("application_process"),
            "alert": service.get("alert"),
            "organizationDescription": organization.get("description"),
            "taxonomies": [{"name": n} for n in (source.get("taxonomy_names") or {}).values() if isinstance(n, str)],
        },
    }


def records_of(fixtures: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Every recorded hit, as a resource record keyed by its service-at-location id."""
    out: dict[str, dict[str, Any]] = {}
    for fixture in fixtures.values():
        hits = (((fixture.get("body") or {}).get("search") or {}).get("hits") or {}).get("hits") or []
        for hit in hits:
            source = hit.get("_source") or {}
            key = source.get("service_at_location_id") or hit.get("_id")
            if key and key not in out:
                out[key] = record_of(source)
    return out


def replay(
    fixtures: dict[str, dict[str, Any]] | None = None, strict: bool = True
) -> Callable[[httpx.Request], httpx.Response]:
    """A request handler. `strict`: an unknown call raises, so a test names the missing fixture."""
    loaded = fixtures if fixtures is not None else load_fixtures()
    regions = load_region_fixtures()
    records = records_of(loaded)

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if urlsplit(url).path.endswith("/resource/batch"):
            ids = json.loads(request.content or b"{}").get("ids") or []
            return httpx.Response(200, json={
                "data": {i: records[i] for i in ids if i in records},
                "errors": [{"id": i, "reason": "Not found", "statusCode": 404} for i in ids if i not in records],
                "meta": {"requested": len(ids), "successful": sum(i in records for i in ids),
                         "failed": sum(i not in records for i in ids)},
            })
        if "/regions" in urlsplit(url).path:
            found = find_region(regions, url)
            if found is None:
                if strict:
                    raise AssertionError(f"no fixture for Regions call: {unquote(urlsplit(url).path)} {params_of(url)}")
                # Offline, an unknown place finds nothing, as a typo would live.
                if urlsplit(url).path.endswith("/regions"):
                    return httpx.Response(200, json={"items": []})
                return httpx.Response(404, json={"message": "No such Region"})
            return httpx.Response(found["status"], json=found["body"])
        fixture = find(loaded, url)
        if fixture is None:
            if strict:
                raise AssertionError(f"no fixture for V2 call: {params_of(url)}")
            return httpx.Response(200, json=EMPTY_BODY)
        return httpx.Response(fixture["status"], json=fixture["body"])

    return handler


def offline_http() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(replay(strict=False)))
