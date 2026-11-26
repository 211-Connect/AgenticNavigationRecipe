"""A street address to a point, for `find_place`. Mapbox, only when a key is set.

The Regions typeahead knows states, counties and ZIP codes (a city finds its ZIPs). A street
address needs a geocoder. This one sends the words the person typed, and nothing else, to
Mapbox's forward geocoding: only when the words look like an address and the Regions API
found nothing for them. Without `MAPBOX_API_KEY` (or the web's `NEXT_PUBLIC_MAPBOX_API_KEY`)
there is no geocoder and an address finds nothing.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Awaitable, Callable

import httpx

MAPBOX_FORWARD = "https://api.mapbox.com/search/geocode/v6/forward"

#: "1200 5th Ave", "12 N Main St": a house number, then a word.
ADDRESS_LIKE = re.compile(r"^\s*\d+[a-z]?\s+\S", re.IGNORECASE)


@dataclass(frozen=True)
class Point:
    #: `point:<lng>,<lat>`, which set_place takes like a Region id.
    id: str
    name: str
    lng: float
    lat: float


Geocoder = Callable[[str], Awaitable[list[Point]]]


def point_id(lng: float, lat: float) -> str:
    return f"point:{lng:.5f},{lat:.5f}"


def parse_point_id(value: str) -> tuple[float, float] | None:
    """(longitude, latitude) from `point:<lng>,<lat>`, or None."""
    if not value.startswith("point:"):
        return None
    try:
        lng, lat = (float(p) for p in value[6:].split(","))
    except ValueError:
        return None
    if not (-180 <= lng <= 180 and -90 <= lat <= 90):
        return None
    return lng, lat


def looks_like_address(text: str) -> bool:
    return bool(ADDRESS_LIKE.match(text or ""))


def mapbox_geocoder(api_key: str, http: httpx.AsyncClient | None = None) -> Geocoder:
    client = http or httpx.AsyncClient(timeout=10)

    async def geocode(text: str) -> list[Point]:
        params = {"q": text.strip()[:200], "country": "us", "limit": "3", "types": "address,street",
                  "access_token": api_key}
        try:
            reply = await client.get(MAPBOX_FORWARD, params=params)
            reply.raise_for_status()
            features = reply.json().get("features") or []
        except (httpx.HTTPError, ValueError):
            return []
        points: list[Point] = []
        for feature in features:
            coords = (feature.get("geometry") or {}).get("coordinates") or []
            props = feature.get("properties") or {}
            if len(coords) != 2:
                continue
            lng, lat = float(coords[0]), float(coords[1])
            name = props.get("full_address") or props.get("name") or text
            points.append(Point(id=point_id(lng, lat), name=name, lng=lng, lat=lat))
        return points

    return geocode
