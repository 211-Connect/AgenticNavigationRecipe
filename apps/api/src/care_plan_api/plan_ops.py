"""Pure functions over the care plan. No I/O, no model: easy to test and to port."""

from __future__ import annotations

from math import asin, cos, radians, sin, sqrt
from typing import Any
from urllib.parse import quote_plus

from sune import (
    SENSITIVE_CODES,
    UNKNOWN_NEED,
    CarePlan,
    CarePlanUpdate,
    CaseNote,
    CodeDetail,
    CodeNote,
    IntentEcho,
    Place,
    PlanNeed,
    Resource,
    label_of,
    need_label,
)
from v2_client import Answer, Hit, SearchResponse

from .contract import Action

URGENCY_ORDER = ["U-0", "U-1", "U-2", "U-3", "U-4", "U-X"]
#: Origins the agent may send as `needs=`. A V2 guess is shown, never sent back as confirmed.
SENDABLE = ("model", "answer")
MAX_CANDIDATES = 9


def _note(item: CodeDetail, turn: int) -> CodeNote:
    return CodeNote(
        code=item.code,
        label=label_of(item.code),
        value=item.value,
        detail=item.detail,
        sensitive=item.code in SENSITIVE_CODES,
        turn=turn,
    )


def _merge_notes(existing: list[CodeNote], incoming: list[CodeDetail], turn: int) -> list[CodeNote]:
    out = list(existing)
    for item in incoming:
        match = next((n for n in out if n.code == item.code and n.value == item.value), None)
        if match is None:
            out.append(_note(item, turn))
        elif item.detail and not match.detail:
            match.detail = item.detail
    return out


def apply_update(
    plan: CarePlan, update: CarePlanUpdate, turn: int, take_needs: bool = True
) -> CarePlan:
    """Fold what the model read into the plan. `take_needs` is False in relay mode."""
    plan = plan.model_copy(deep=True)
    if take_needs:
        for item in update.needs:
            need = plan.need(item.code)
            if need is None:
                need = PlanNeed(code=item.code, label=need_label(item.code), turn=turn)
                plan.needs.append(need)
            if item.urgency != "U-X":
                need.urgency = item.urgency
            need.barriers = _merge_notes(need.barriers, item.barriers, turn)
    if update.stance_direction:
        code = update.stance_direction
        plan.stance_direction = CodeNote(code=code, label=label_of(code), turn=turn)
    if update.stance_relationship:
        code = update.stance_relationship
        plan.stance_relationship = CodeNote(code=code, label=label_of(code), turn=turn)
    plan.characteristics = _merge_notes(plan.characteristics, update.characteristics, turn)
    known = {n.text.strip().lower() for n in plan.case_notes}
    for text in update.case_notes:
        if text.strip() and text.strip().lower() not in known:
            plan.case_notes.append(CaseNote(text=text.strip(), turn=turn))
            known.add(text.strip().lower())
    if update.place and (update.place.label or update.place.zip):
        zip_code = (update.place.zip or "").strip()
        plan.place = Place(
            label=update.place.label or zip_code,
            region=[f"zip:{zip_code}"] if len(zip_code) == 5 and zip_code.isdigit() else [],
        )
    if update.access_word:
        plan.access_word = update.access_word
    if update.immediate_danger:
        plan.danger = True
    return plan


def sendable_needs(plan: CarePlan) -> list[PlanNeed]:
    return [n for n in plan.needs if n.origin in SENDABLE and n.code != UNKNOWN_NEED]


def urgency_groups(needs: list[PlanNeed]) -> list[tuple[str, list[PlanNeed]]]:
    """Needs that share an urgency level go in one call. Most urgent first."""
    groups: dict[str, list[PlanNeed]] = {}
    for need in needs:
        groups.setdefault(need.urgency, []).append(need)
    return [(u, groups[u]) for u in URGENCY_ORDER if u in groups]


def most_urgent(needs: list[PlanNeed]) -> str | None:
    known = [n.urgency for n in needs if n.urgency != "U-X"]
    return min(known, key=URGENCY_ORDER.index) if known else None


def _miles(a: tuple[float, float], b: tuple[float, float]) -> float:
    lng1, lat1, lng2, lat2 = map(radians, (a[0], a[1], b[0], b[1]))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lng2 - lng1) / 2) ** 2
    return round(3958.8 * 2 * asin(sqrt(h)), 1)


def _address(physical: dict[str, Any] | None) -> str | None:
    if not physical:
        return None
    street = " ".join(p for p in (physical.get("address_1"), physical.get("address_2")) if p)
    city = ", ".join(p for p in (physical.get("city"), physical.get("state")) if p)
    parts = [p for p in (street, " ".join(p for p in (city, physical.get("postal_code")) if p)) if p]
    return ", ".join(parts) or None


def resource_from_hit(hit: Hit, origin: tuple[float, float] | None = None) -> Resource:
    """A card's data from a V2 hit. Directions is a maps link: it never goes through the agent."""
    src = hit.source
    location = src.get("location") or {}
    point = (location.get("point") or {}).get("coordinates") or []
    coords = (float(point[0]), float(point[1])) if len(point) == 2 else None
    address = _address(location.get("physical_address"))
    destination = f"{coords[1]},{coords[0]}" if coords else quote_plus(address or "")
    service = src.get("service") or {}
    return Resource(
        id=hit.id,
        name=src.get("name") or service.get("name") or "Service",
        organization=(src.get("organization") or {}).get("name"),
        description=src.get("summary") or src.get("description") or service.get("description"),
        phone=src.get("phone"),
        website=src.get("url"),
        email=src.get("email"),
        address=address,
        coords=coords,
        schedule=src.get("schedule"),
        minimum_age=src.get("minimum_age"),
        maximum_age=src.get("maximum_age"),
        attribution=src.get("attribution"),
        matched_needs=list(hit.matched_needs or []),
        distance_miles=_miles(origin, coords) if origin and coords else None,
        directions_url=(
            f"https://www.google.com/maps/dir/?api=1&destination={destination}"
            if destination
            else None
        ),
    )


def file_results(
    plan: CarePlan,
    codes: list[str],
    response: SearchResponse,
    url: str,
    query: str | None,
) -> list[str]:
    """File each hit under the needs it covers. Returns the codes whose cards changed.

    A hit is a candidate for a need when its `matched_needs` holds the code. When no hit
    covers the need, the keyword matches are shown instead (needs reorder; they never filter).
    Dismissed resources are hidden here, because V2 cannot exclude a resource.
    """
    origin = plan.place.coords if plan.place else None
    hits = [h for h in response.hits if h.id not in plan.dismissed]
    echo = {n.value: n for n in response.intent.needs}
    urgency = response.intent.urgency
    changed: list[str] = []
    for code in codes:
        need = plan.need(code)
        if need is None:
            continue
        covering = [h for h in hits if h.matched_needs and code in h.matched_needs]
        chosen = covering or hits
        candidates = [resource_from_hit(h, origin) for h in chosen[:MAX_CANDIDATES]]
        if [c.id for c in candidates] != [c.id for c in need.candidates] or need.v2_url != url:
            changed.append(code)
        need.candidates = candidates
        need.query = query
        need.v2_url = url
        if code in echo:
            e = echo[code]
            need.intent = IntentEcho(source=e.source, state=e.state, confidence=e.confidence)
        if urgency is not None:
            need.urgency_intent = IntentEcho(source=urgency.source, state=urgency.state)
    return changed


def apply_action(plan: CarePlan, action: Action) -> CarePlan:
    """Add, dismiss or remove. No LLM call and no V2 call."""
    plan = plan.model_copy(deep=True)
    rid = action.resource_id
    if action.type == "dismiss":
        if rid not in plan.dismissed:
            plan.dismissed.append(rid)
        for need in plan.needs:
            need.candidates = [c for c in need.candidates if c.id != rid]
        return plan
    targets = [n for n in plan.needs if action.need_code in (None, n.code)]
    for need in targets:
        if action.type == "remove":
            need.resources = [r for r in need.resources if r.id != rid]
        elif action.type == "add" and all(r.id != rid for r in need.resources):
            found = next((c for c in need.candidates if c.id == rid), None)
            # A resource that covers several needs is listed under each of them.
            if found and (action.need_code == need.code or need.code in found.matched_needs):
                need.resources.append(found)
    return plan


def apply_answer(plan: CarePlan, answer: Answer, turn: int) -> CarePlan:
    """Write a tapped answer into the plan: each value joins its own parameter."""
    plan = plan.model_copy(deep=True)
    if answer.needs is not None:
        for code in answer.needs:
            need = plan.need(code)
            if need is None:
                plan.needs.append(
                    PlanNeed(code=code, label=need_label(code), origin="answer", turn=turn)
                )
            elif need.origin not in SENDABLE:
                need.origin = "answer"
    if answer.passed_needs is not None:
        plan.passed_needs = list(answer.passed_needs)
    if answer.urgency and answer.urgency != "U-X":
        for need in plan.needs:
            if need.urgency == "U-X":
                need.urgency = answer.urgency  # type: ignore[assignment]
    return plan
