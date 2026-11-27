"""Pure functions over the care plan. No I/O, no model: easy to test and to port."""

from __future__ import annotations

from math import asin, cos, radians, sin, sqrt
from typing import Any
from urllib.parse import parse_qsl, quote_plus, urlsplit

from sune import (
    SENSITIVE_CODES,
    UNKNOWN_NEED,
    CarePlan,
    CarePlanUpdate,
    CaseNote,
    CodeDetail,
    CodeNote,
    ContactLine,
    IntentEcho,
    PhoneLine,
    Place,
    PlanNeed,
    Resource,
    ResourceDetails,
    SearchSignal,
    label_of,
    need_label,
    needs,
    needs_place,
)
from v2_client import Answer, Hit, ResourceRecord, SearchParams, SearchResponse

from .contract import Action

URGENCY_ORDER = ["U-0", "U-1", "U-2", "U-3", "U-4", "U-X"]
#: Origins the agent may send as `needs=`. A V2 guess is shown, never sent back as confirmed.
SENDABLE = ("model", "answer")
MAX_CANDIDATES = 9
#: Hits kept per need across searches: the pool the agent's list is drawn from.
MAX_POOL = 60
#: Services one "next page" adds to the end of a list: the page the person sees is 10.
SHOW_MORE = 10


#: General help: a person to help them through it, and money for basic needs. Services
#: like these take one-off requests that have no service of their own.
GENERAL_NEEDS = ("N-ACC-02", "N-MON-01")


def covers(response: SearchResponse, code: str, broad: str | tuple[str, ...] | None = None) -> bool:
    """True when a hit is for the need: V2 matched it to the code, or, for a widened search,
    to one of the needs it was widened to (or a need under one)."""
    wider = (broad,) if isinstance(broad, str) else tuple(broad or ())
    for hit in response.hits:
        matched = hit.matched_needs or []
        if code in matched:
            return True
        if any(m == w or m.startswith(f"{w}-") for w in wider for m in matched):
            return True
    return False


def broader_need(code: str) -> str | None:
    """The tier-1 need over a tier-2 one: N-TRN-04 -> N-TRN. None for a tier-1 code."""
    parts = code.split("-")
    if len(parts) < 3:
        return None
    parent = "-".join(parts[:2])
    return parent if parent != code else None


def plan_settled(plan: CarePlan) -> bool:
    """Every need the person told us about has a service in their plan, or they moved past it,
    and the plan holds at least one: the moment to close, offer the PDF and look further."""
    own = [n for n in plan.needs if n.origin in SENDABLE and n.code != UNKNOWN_NEED]
    return bool(own) and any(n.resources for n in own) and all(n.resources or n.status == "done" for n in own)


def sune_map(code: str) -> dict[str, list[str]]:
    """Where a need sits in SUNE, for broadening: the other needs of its tier-1 category (next
    door), and more general help (the category, then the general help a widened search uses).
    SUNE does not say which categories go together; the model picks a separate one itself."""
    parent = broader_need(code) or code
    next_door = [c for c, n in needs().items() if n.get("tier1") == parent and c != code]
    return {"next_door": next_door, "general": [g for g in (parent, *GENERAL_NEEDS) if g != code]}


def record_signal(plan: CarePlan, signal: SearchSignal) -> None:
    """Keep a widened search or a service gap, once per need, area and kind, with a case note
    a person can read. A gap later filled by a widened search is replaced, not kept twice."""
    key = (signal.kind, signal.need_code, signal.place)
    plan.signals = [s for s in plan.signals if (s.kind, s.need_code, s.place) != key]
    if signal.kind == "widened":
        plan.signals = [s for s in plan.signals if not (s.kind == "service_gap" and s.need_code == signal.need_code)]
    plan.signals.append(signal)
    where = f" near {signal.place}" if signal.place else ""
    if signal.kind == "reassessed":
        text = f"Reassessed the need: {'; '.join(signal.steps)}."
    elif signal.kind == "service_gap":
        text = (f"Possible service gap: {signal.need_label}{where}. Nothing fit, even after widening "
                f"({'; '.join(signal.steps) or 'no wider search possible'}).")
    else:
        text = f"Found by widening: {signal.need_label}{where} ({'; '.join(signal.steps)})."
    known = {n.text for n in plan.case_notes}
    if text not in known:
        plan.case_notes.append(CaseNote(text=text, turn=signal.turn))


def params_from_url(url: str, next_page: bool = False) -> SearchParams:
    """The parameters of a search, read back from its URL: the same search again, or its
    next page. Tenant and locale are the client's own and are left out."""
    q = dict(parse_qsl(urlsplit(url).query))
    split = lambda key: tuple(v for v in q.get(key, "").split(",") if v)
    lng_lat = tuple(float(v) for v in q["coords"].split(",")) if q.get("coords") else None
    page = int(q.get("page") or 1)
    return SearchParams(
        query=q.get("query"), needs=split("needs"), passed_needs=split("passed_needs"),
        urgency=q.get("urgency"), clarify=q.get("clarify"),  # type: ignore[arg-type]
        coords=lng_lat if lng_lat and len(lng_lat) == 2 else None,  # type: ignore[arg-type]
        region=split("region"), distance=int(q["distance"]) if q.get("distance") else None,
        sort=q.get("sort"),  # type: ignore[arg-type]
        limit=int(q["limit"]) if q.get("limit") else None,
        page=page + 1 if next_page else (page if q.get("page") else None),
    )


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


def apply_update(plan: CarePlan, update: CarePlanUpdate, turn: int) -> CarePlan:
    """Fold what the model read into the plan."""
    plan = plan.model_copy(deep=True)
    for item in update.needs:
        need = plan.need(item.code)
        old = plan.need(item.replaces) if item.replaces else None
        if need is None:
            need = PlanNeed(code=item.code, label=need_label(item.code), turn=turn)
            if old is not None:
                # The corrected need takes the old one's place in the order, and its status.
                need.status = old.status
                plan.needs.insert(plan.needs.index(old), need)
            else:
                plan.needs.append(need)
        if old is not None and old is not need:
            # What the person added under the old reading stays theirs, under the new one.
            need.resources += [r for r in old.resources if all(r.id != x.id for x in need.resources)]
            plan.needs.remove(old)
            if old.code not in plan.retired:
                plan.retired.append(old.code)
            if plan.focus == old.code:
                plan.focus = need.code
            record_signal(plan, SearchSignal(kind="reassessed", need_code=need.code, need_label=need.label,
                                             place=plan.place.label if plan.place else None,
                                             steps=[f"{old.label} → {need.label}"], judged_by="agent", turn=turn))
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
    # A place already found (a Region, with its outline) is kept: the model naming it again
    # must not trade it for a bare label.
    if update.place and (update.place.label or update.place.zip) and not (plan.place and plan.place.region):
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


#: A new need this urgent takes the focus from a less urgent one.
PREEMPTS = ("U-0", "U-1")


def refocus(plan: CarePlan) -> CarePlan:
    """One need at a time: keep the active need, or make the most urgent waiting one active.

    Order: a safety need first once the person is in danger, then urgency (U-0 first, U-X
    last), then the order the person said them. A new U-0 or U-1 need takes the focus from a
    less urgent one, which goes back to waiting. Works in place, and returns the plan.
    """
    own = sendable_needs(plan)
    for need in own:
        need.needs_place = needs_place(need.code)

    def rank(need: PlanNeed) -> tuple[int, int, int, int]:
        safety = 0 if plan.danger and need.code.startswith("N-SAF") else 1
        # A need the person already has a service for comes after the ones they do not.
        covered = 1 if need.resources else 0
        return (safety, covered, URGENCY_ORDER.index(need.urgency), own.index(need))

    waiting = [n for n in own if n.status == "waiting"]
    current = next((n for n in own if n.code == plan.focus and n.status == "active"), None)
    if current is not None and waiting:
        best = min(waiting, key=rank)
        pinned = plan.focus_pinned and not (plan.danger and best.code.startswith("N-SAF"))
        if not pinned and best.urgency in PREEMPTS and rank(best) < rank(current):
            current.status = "waiting"
            current = None
    if current is None:
        current = min(waiting, key=rank) if waiting else None
    for need in own:
        if need.status == "active" and need is not current:
            need.status = "waiting"
    if current is not None:
        current.status = "active"
    plan.focus = current.code if current else None
    return plan


def switch_focus(plan: CarePlan, code: str) -> CarePlan:
    """The person asked about another need now: it becomes active, and the old one waits."""
    target = plan.need(code)
    if target is None or target.status == "done":
        return plan
    for need in plan.needs:
        if need.status == "active":
            need.status = "waiting"
    target.status = "active"
    plan.focus = code
    return plan


def advance(plan: CarePlan) -> CarePlan:
    """The person is done with the active need: mark it done and pick the next one."""
    need = plan.active_need
    if need is not None:
        need.status = "done"
    plan.focus = None
    plan.focus_pinned = False
    refocus(plan)
    # A need that already has a service in the plan is met: Next goes past it.
    while plan.focus and (current := plan.need(plan.focus)) is not None and current.resources:
        current.status = "done"
        plan.focus = None
        refocus(plan)
    return plan


def place_gate(plan: CarePlan) -> bool:
    """True when the active need is met near the person and code does not know where yet."""
    need = plan.active_need
    return bool(
        need is not None
        and need.needs_place
        and plan.place is None
        and not plan.place_declined
        and not plan.danger
    )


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
    physical = location.get("physical_address") or {}
    address = _address(physical)
    virtual = str(physical.get("type") or "").lower() == "virtual"
    note = " ".join(str(location.get("description") or "").split())[:160] or None
    destination = f"{coords[1]},{coords[0]}" if coords else quote_plus(address or "")
    service = src.get("service") or {}
    organization = (src.get("organization") or {}).get("name")
    key_parts = [" ".join(str(p or "").lower().split()) for p in (service.get("name"), organization)]
    return Resource(
        id=hit.id,
        service_at_location_id=src.get("service_at_location_id"),
        name=src.get("name") or service.get("name") or "Service",
        organization=organization,
        description=src.get("summary") or src.get("description") or service.get("description"),
        phone=src.get("phone"),
        website=src.get("url"),
        email=src.get("email"),
        address=address,
        coords=coords,
        virtual=virtual,
        location_name=location.get("name"),
        service_key="|".join(key_parts) if all(key_parts) else None,
        location_note=note if virtual else None,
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


def _text(value: Any) -> str | None:
    """A record's text, trimmed; blank, "n/a" and non-text values are None."""
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text if text and text.lower() not in ("n/a", "na", "none listed") else None


def _texts(values: Any) -> list[str]:
    out: list[str] = []
    for value in values if isinstance(values, list) else []:
        if isinstance(value, dict):
            value = value.get("name") or value.get("document") or value.get("value")
        text = _text(value)
        if text and text not in out:
            out.append(text)
    return out


def _phones(values: Any) -> list[PhoneLine]:
    lines: list[PhoneLine] = []
    rows = [v for v in values if isinstance(v, dict)] if isinstance(values, list) else []
    for row in sorted(rows, key=lambda r: r.get("rank") if isinstance(r.get("rank"), (int, float)) else 99):
        number = _text(row.get("number"))
        if number and all(p.number != number or p.type != row.get("type") for p in lines):
            lines.append(PhoneLine(number=number, type=_text(row.get("type")), description=_text(row.get("description"))))
    return lines


def _record_address(addresses: Any) -> str | None:
    rows = [a for a in addresses if isinstance(a, dict)] if isinstance(addresses, list) else []
    physical = [a for a in rows if str(a.get("type") or "physical").lower() == "physical"] or rows
    if not physical:
        return None
    first = min(physical, key=lambda a: a.get("rank") if isinstance(a.get("rank"), (int, float)) else 99)
    return _address({
        "address_1": first.get("address_1"), "address_2": first.get("address_2"), "city": first.get("city"),
        "state": first.get("stateProvince"), "postal_code": first.get("postalCode"),
    })


def details_from_record(record: ResourceRecord, page_url: str | None = None) -> ResourceDetails:
    """The details view's data from a resource record, the way Norse's resource page reads it
    (Norse `resource-service.ts`): the translation first, then the record's own fields."""
    raw = record.model_dump(by_alias=True)
    t = record.translation or {}
    area = t.get("serviceAreaDescription") or raw.get("serviceAreaName")
    if not area and isinstance(raw.get("serviceArea"), dict):
        area = ", ".join(_texts(raw["serviceArea"].get("description"))) or None
    contacts = []
    for c in (t.get("contacts") or raw.get("contacts") or []):
        if not isinstance(c, dict):
            continue
        line = ContactLine(name=_text(c.get("name")), title=_text(c.get("title")),
                           email=_text(c.get("email")), phones=_phones(c.get("phones")))
        if line.name or line.email or line.phones:
            contacts.append(line)
    return ResourceDetails(
        service_name=_text(t.get("serviceName")),
        alert=_text(t.get("alert")),
        description=_text(t.get("serviceDescription")) or _text(t.get("serviceSummary")),
        eligibility=_text(t.get("eligibilities")),
        application_process=_text(t.get("applicationProcess")),
        required_documents=_texts(t.get("requiredDocuments")),
        fees=_text(t.get("fees")),
        hours=_text(t.get("hours")) or _text(t.get("hoursDescription")),
        languages=_texts(t.get("languages")) or _texts(raw.get("languages")),
        interpretation_services=_text(t.get("interpretationServices")),
        accessibility=_text(t.get("accessibility")),
        transportation=_text(t.get("transportation")),
        service_area=_text(area),
        phones=_phones(t.get("phoneNumbers") or raw.get("phoneNumbers")),
        contacts=contacts,
        email=_text(raw.get("email")),
        website=_text(raw.get("website")),
        address=_record_address(raw.get("addresses")),
        location_name=_text(raw.get("locationName")),
        organization_name=_text(raw.get("organizationName")),
        organization_description=_text(t.get("organizationDescription")),
        organization_url=_text(raw.get("organizationUrl")),
        categories=_texts(t.get("taxonomies")),
        last_assured=_text(raw.get("lastAssuredDate")),
        attribution=_text(raw.get("attribution")),
        page_url=page_url,
    )


def states_of_hits(hits: list[Hit], share: float = 0.2, minimum: int = 5) -> tuple[str, ...]:
    """The states a tenant serves, from where its services are: each state holding at least
    `share` of the hits that have an address, most first. Fewer than `minimum` addressed hits
    tell nothing. A bias for the place lookup, never a filter: people cross state lines."""
    counts: dict[str, int] = {}
    for hit in hits:
        physical = ((hit.source.get("location") or {}).get("physical_address") or {})
        state = str(physical.get("state") or "").strip().upper()
        if len(state) == 2:
            counts[state] = counts.get(state, 0) + 1
    total = sum(counts.values())
    if total < minimum:
        return ()
    return tuple(s for s, n in sorted(counts.items(), key=lambda kv: -kv[1]) if n / total >= share)


def _in_ring(ring: list[Any], x: float, y: float) -> bool:
    """Ray casting: is (x, y) inside the closed ring of [lng, lat] points?"""
    inside = False
    pts = [p for p in ring if isinstance(p, (list, tuple)) and len(p) >= 2]
    for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / ((y2 - y1) or 1e-12) + x1:
            inside = not inside
    return inside


def area_contains(geometry: dict[str, Any] | None, point: tuple[float, float] | None) -> bool | None:
    """Whether a service area (GeoJSON Polygon or MultiPolygon) holds the point (lng, lat).
    None when either is missing, or the shape is not one of those."""
    if not geometry or point is None:
        return None
    coords = geometry.get("coordinates") or []
    kind = geometry.get("type")
    polygons = [coords] if kind == "Polygon" else coords if kind == "MultiPolygon" else None
    if polygons is None:
        return None
    x, y = point
    return any(
        poly and _in_ring(poly[0], x, y) and not any(_in_ring(hole, x, y) for hole in poly[1:])
        for poly in polygons
    )


def rank_by_area(order: list[str], pool: dict[str, Resource], areas: dict[str, Any],
                 centre: tuple[float, float] | None) -> list[str]:
    """A list in the agent's order, except that a service with no pin whose service area is
    known not to cover the person's area moves to the end. Marks each with `serves_area` (True,
    False, or None when not known). A pinned service has a distance instead. No place: as is."""
    if centre is None:
        return list(order)
    keep: list[str] = []
    last: list[str] = []
    for rid in order:
        resource = pool.get(rid)
        if resource is not None:
            resource.serves_area = None if resource.coords else area_contains(areas.get(detail_key(resource)), centre)
        (last if resource is not None and resource.serves_area is False else keep).append(rid)
    return keep + last


#: A pinned service closer than this to the person's area keeps the agent's place in the list.
NEAR_MILES = 15
#: A pinned service farther than this from the person's area is left off the list, unless
#: nothing near is on it or a widened search found it farther out on purpose.
FAR_MILES = 50


def searched_near(url: str | None) -> bool:
    """True when a search URL carries the person's place (a Region or a point)."""
    return bool(url) and bool(params_from_url(url).region or params_from_url(url).coords)


def _outline_points(geometry: dict[str, Any] | None) -> list[tuple[float, float]]:
    coordinates = (geometry or {}).get("coordinates") or []
    kind = (geometry or {}).get("type")
    polygons = [coordinates] if kind == "Polygon" else coordinates if kind == "MultiPolygon" else []
    return [(float(p[0]), float(p[1])) for poly in polygons for ring in poly[:1] for p in ring
            if isinstance(p, (list, tuple)) and len(p) >= 2]


def miles_from_place(resource: Resource, place: Place | None) -> float | None:
    """How far a pinned service is from the person: from their point, or from the edge of
    their Region (0 inside it). None when either has no location to measure.

    A Region's centroid is not where the person is, so a Region is measured from its outline:
    a service across town is 0, one in the next city is the few miles past the line."""
    if place is None or resource.coords is None or resource.virtual:
        return None
    if place.coords:
        return _miles(place.coords, resource.coords)
    inside = area_contains(place.geometry, resource.coords)
    if inside is None:
        return None
    if inside:
        return 0.0
    points = _outline_points(place.geometry)
    return min(_miles(p, resource.coords) for p in points) if points else None


def town_of(resource: Resource) -> str | None:
    """The town in a service's address ("…, Seattle, WA 98134" gives "Seattle")."""
    parts = [p.strip() for p in (resource.address or "").split(",") if p.strip()]
    return parts[-2] if len(parts) >= 2 else None


def where_text(resource: Resource, place: Place | None) -> str:
    """Where a service is, in a few words, for the agent's notes: the town, and how far from
    the person's area once it is known."""
    if resource.virtual:
        return "phone or online"
    town = town_of(resource)
    miles = miles_from_place(resource, place)
    if miles is None:
        return town or "place not known"
    area = place.label if place and place.label else "the person's area"
    distance = f"in {area}" if miles == 0 else f"{miles:.0f} mi from {area}"
    return f"{town}, {distance}" if town else distance


def keep_near(order: list[str], pool: dict[str, Resource], place: Place | None) -> tuple[list[str], list[str]]:
    """The list with the person's area enforced in code, not left to the model's picks: the
    services in or near the area keep the agent's order, the ones farther out follow nearest
    first, and the far ones are left off when something near is listed. A service a widened
    search found farther out (found_by="area") was asked for and stays. Returns (list, left off)."""
    if place is None:
        return list(order), []
    near: list[str] = []
    out: list[tuple[float, str]] = []
    for rid in order:
        resource = pool.get(rid)
        miles = miles_from_place(resource, place) if resource is not None else None
        (near.append(rid) if miles is None or miles <= NEAR_MILES else out.append((miles, rid)))
    out.sort(key=lambda pair: pair[0])
    pinned_near = any(pool.get(r) is not None and miles_from_place(pool[r], place) is not None for r in near)
    kept, left = [], []
    for miles, rid in out:
        resource = pool.get(rid)
        far = miles > FAR_MILES and pinned_near and not (resource and resource.found_by == "area")
        (left if far else kept).append(rid)
    return near + kept, left


def detail_key(resource: Resource) -> str:
    """The id the resource endpoints know a service by."""
    return resource.service_at_location_id or resource.id


def missing_details(plan: CarePlan, ids: list[str]) -> list[str]:
    """The record ids still to fetch for these listed services, in order."""
    wanted = set(ids)
    keys: list[str] = []
    for need in plan.needs:
        for c in need.candidates:
            if c.id in wanted and c.details is None and detail_key(c) not in keys:
                keys.append(detail_key(c))
    return keys


def attach_details(plan: CarePlan, details: dict[str, ResourceDetails]) -> int:
    """Put fetched records on every copy of their service: candidates and added ones."""
    count = 0
    for need in plan.needs:
        for r in [*need.candidates, *need.resources]:
            found = details.get(detail_key(r))
            if found is not None and r.details is None:
                r.details = found
                count += 1
    return count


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
        # A record already fetched stays with its service when a new search finds it again.
        fetched = {c.id: c.details for c in need.candidates if c.details is not None}
        for c in candidates:
            c.details = fetched.get(c.id)
        if [c.id for c in candidates] != [c.id for c in need.candidates[: len(candidates)]] or need.v2_url != url:
            changed.append(code)
        # A new search adds to the pool, newest first; it does not wipe what was found.
        new_ids = {c.id for c in candidates}
        kept = [c for c in need.candidates if c.id not in new_ids and c.id not in plan.dismissed]
        need.candidates = (candidates + kept)[:MAX_POOL]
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
            need.shown = [i for i in need.shown if i != rid]
        return plan
    if action.type == "pick_location":
        for need in plan.needs:
            found = next((c for c in need.candidates if c.id == rid), None)
            if found and found.service_key and action.need_code in (None, need.code):
                need.picked[found.service_key] = rid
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
