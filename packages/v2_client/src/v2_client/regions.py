"""Regions: a typed place ("King County", "98101") to a Region id, and an id to its outline.

Two routes, both through the gateway with the same V2 key:

* `GET /v1/internal/regions?q=&types=&states=&limit=`: the typeahead (states, counties and
  ZIPs; a city finds its ZIPs). `states` is a bias, not a filter. No geometry.
* `GET /v1/internal/regions/{id}`: one Region with its GeoJSON outline, for a map.

Regions are not tenant data, so neither route takes a tenant. (The public
`GET /v1/regions/{id}` answers the same body but wants an `x-tenant-id` header.)

The id (`county:53033`, `zip:98101`, `state:WA`) is what V2 search takes as `region=`.
"""

from __future__ import annotations

import re
from typing import Any, Literal
from urllib.parse import quote, urlencode

from pydantic import BaseModel, Field

RegionType = Literal["state", "county", "place", "zip"]

#: The id forms Norse-API accepts (`^(state:[A-Z]{2}|county:\d{5}|place:\d{7}|zip:\d{5})$`).
REGION_ID = re.compile(r"^(state:[A-Z]{2}|county:\d{5}|place:\d{7}|zip:\d{5})$")
ZIP = re.compile(r"^\s*(\d{5})(?:-\d{4})?\s*$")


STATES = {
    "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
    "colorado": "CO", "connecticut": "CT", "delaware": "DE", "district of columbia": "DC",
    "florida": "FL", "georgia": "GA", "hawaii": "HI", "idaho": "ID", "illinois": "IL",
    "indiana": "IN", "iowa": "IA", "kansas": "KS", "kentucky": "KY", "louisiana": "LA",
    "maine": "ME", "maryland": "MD", "massachusetts": "MA", "michigan": "MI", "minnesota": "MN",
    "mississippi": "MS", "missouri": "MO", "montana": "MT", "nebraska": "NE", "nevada": "NV",
    "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
    "north carolina": "NC", "north dakota": "ND", "ohio": "OH", "oklahoma": "OK", "oregon": "OR",
    "pennsylvania": "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
    "tennessee": "TN", "texas": "TX", "utah": "UT", "vermont": "VT", "virginia": "VA",
    "washington": "WA", "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
    "puerto rico": "PR",
}
CODES = set(STATES.values())


def split_state(text: str) -> tuple[str, str | None]:
    """"King County, Washington" -> ("King County", "WA").

    The typeahead needs every word to match the name, and names hold the postal code
    ("King County, WA"), so a spelled-out state finds nothing. A trailing state becomes the
    `states` bias instead: its name, or its postal code in capitals or after a comma (so
    "near me" is not Maine). A state on its own is left as it is: the typeahead finds
    states by name.
    """
    words = " ".join((text or "").replace(",", " , ").split())
    lowered = words.lower()
    found: tuple[int, str] | None = None
    for name, code in STATES.items():
        if lowered.endswith(" " + name) and (found is None or len(name) > found[0]):
            found = (len(name), code)
    for code in CODES:
        if words.endswith(" " + code) or lowered.endswith(" , " + code.lower()):
            if found is None or 2 > found[0]:
                found = (2, code)
    if found is not None:
        rest = words[: len(words) - found[0]].strip(" ,")
        if rest:
            return rest.replace(" , ", ", "), found[1]
    return words.replace(" , ", ", ").strip(" ,"), None


def is_region_id(value: str) -> bool:
    return bool(REGION_ID.match(value or ""))


def zip_of(text: str) -> str | None:
    """A ZIP code typed on its own ("98101", "98101-1234"), or None."""
    match = ZIP.match(text or "")
    return match.group(1) if match else None


class LatLng(BaseModel):
    lat: float
    lng: float


class RegionSummary(BaseModel):
    id: str
    type: RegionType
    name: str
    state: str | None = None
    centroid: LatLng | None = None


class RegionSearch(BaseModel):
    items: list[RegionSummary] = Field(default_factory=list)


class Attribution(BaseModel):
    text: str
    url: str | None = None


class RegionDetail(RegionSummary):
    fips: str | None = None
    zip: str | None = None
    #: GeoJSON Polygon or MultiPolygon.
    geometry: dict[str, Any] | None = None
    attribution: Attribution | None = None


def regions_url(
    base_url: str,
    q: str,
    types: tuple[str, ...] = (),
    states: tuple[str, ...] = (),
    limit: int = 5,
) -> str:
    pairs: list[tuple[str, str]] = [("q", q.strip())]
    if types:
        pairs.append(("types", ",".join(types)))
    if states:
        pairs.append(("states", ",".join(states)))
    pairs.append(("limit", str(limit)))
    return f"{base_url.rstrip('/')}/v1/internal/regions?{urlencode(pairs)}"


def region_url(base_url: str, region_id: str) -> str:
    return f"{base_url.rstrip('/')}/v1/internal/regions/{quote(region_id, safe=':')}"
