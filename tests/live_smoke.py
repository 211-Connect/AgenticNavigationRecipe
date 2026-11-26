#!/usr/bin/env python3
"""Live contract check against V2. Not part of `make test`: it needs a key.

  uv run python tests/live_smoke.py                 check the contract
  uv run python tests/live_smoke.py --record DIR    also save each answer under DIR

Reads V2_BASE_URL, V2_TENANT_ID and V2_API_KEY from the environment or .env. It reruns the
request of every fixture in fixtures/v2 and checks only the contract: the status, the
required fields, the parameter names of the options, and the question shape. It does not
compare result lists, which change with the data.

The committed fixtures are synthetic (see their `_meta`). Answers saved with --record are
real tenant data: review them before committing, and expect the offline tests' assertions on
names and counts to need updating if you swap them in.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

from care_plan_api.offline import load_fixtures
from care_plan_api.settings import get_settings
from v2_client import (
    SearchParams,
    V2Client,
    V2Error,
    canonical_type,
    hotlines_of,
    placement_of,
)

PARAMETERS = {"needs", "passed_needs", "urgency", None}
PLACEMENTS = {"popup", "before_results", "with_results"}


def params_from(request: dict[str, str]) -> SearchParams:
    data: dict = dict(request)
    for key in ("needs", "passed_needs"):
        if key in data:
            data[key] = tuple(data[key].split(","))
    for key in ("limit", "page", "distance"):
        if key in data:
            data[key] = int(data[key])
    return SearchParams(**data)


def check(name: str, response) -> list[str]:
    problems: list[str] = []
    if response.rules_version is None:
        problems.append("rules_version missing")
    if response.intent.urgency is None:
        problems.append("intent.urgency missing")
    for need in response.intent.needs:
        if need.source not in ("caller", "inferred") or need.state not in ("use", "ask"):
            problems.append(f"intent.needs {need.value}: {need.source}/{need.state}")
    if len(response.questions) > 3:
        problems.append(f"{len(response.questions)} questions (at most 3)")
    for question in response.questions:
        if placement_of(question) not in PLACEMENTS:
            problems.append(f"question {question.id}: placement {question.placement}")
        for option in question.options:
            if option.parameter not in PARAMETERS:
                problems.append(f"question {question.id}: parameter {option.parameter}")
        if canonical_type(question.type) == "emergency" and not hotlines_of(question):
            problems.append(f"question {question.id}: emergency question without hotlines")
    for hit in response.hits:
        if not hit.source.get("name"):
            problems.append(f"hit {hit.id}: no name")
            break
    return problems


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--record", metavar="DIR", help="save each live answer as JSON under DIR")
    args = parser.parse_args()
    settings = get_settings()
    if not (settings.v2_tenant_id and settings.v2_api_key):
        print("V2_TENANT_ID and V2_API_KEY are needed (fill .env).", file=sys.stderr)
        return 2
    client = V2Client(settings.v2_base_url, settings.v2_tenant_id, settings.v2_api_key, settings.v2_locale)
    failed = 0
    for name, fixture in load_fixtures().items():
        if name == "pins":
            continue
        try:
            params = params_from(fixture["request"])
        except ValueError as error:
            print(f"SKIP {name}: {error}")
            continue
        expected = fixture["status"]
        if expected != 200:
            # The client refuses to build a bad request (it drops N-X), so send this one raw.
            raw = dict(fixture["request"], tenant_id=settings.v2_tenant_id, locale=settings.v2_locale)
            reply = await client._http.get(
                f"{settings.v2_base_url}/v2/search", params=raw, headers=client._headers
            )
            ok = reply.status_code == expected
            failed += not ok
            print(f"{'ok  ' if ok else 'FAIL'} {name}: status {reply.status_code} (expected {expected})")
            continue
        try:
            result = await client.search(params)
        except V2Error as error:
            ok = error.status == expected
            failed += not ok
            print(f"{'ok  ' if ok else 'FAIL'} {name}: status {error.status} (fixture has {expected})")
            continue
        problems = check(name, result.response)
        if expected != 200:
            problems.append(f"status 200, fixture has {expected}")
        failed += bool(problems)
        shape = "legacy" if any(q.placement is None for q in result.response.questions) else "contract v2"
        summary = f"{len(result.response.hits)} hits, {len(result.response.questions)} questions ({shape}), weak_match={result.response.weak_match}"
        print(f"{'FAIL' if problems else 'ok  '} {name}: {summary}{' | ' + '; '.join(problems) if problems else ''}")
        if args.record:
            out = Path(args.record)
            out.mkdir(parents=True, exist_ok=True)
            body = result.response.model_dump(by_alias=True)
            (out / f"{name}.json").write_text(
                json.dumps({"request": fixture["request"], "status": 200, "body": body}, indent=2) + "\n",
                encoding="utf-8",
            )
    await client.aclose()
    print("contract check:", "FAILED" if failed else "passed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
