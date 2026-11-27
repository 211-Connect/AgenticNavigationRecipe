"""Which needs are met at, or from, a place near the person.

A food bank, a clinic, a shelter or a WIC office is a place the person goes. In-home care,
home repairs, meals on wheels and rides come to them. Either way the search must know where
the person is, so the agent asks before it searches. Phone and online help (benefits, legal
advice lines, tax help, insurance) needs no place: those needs are left out.

A code table, not the model's judgment, so the same need asks on every model. Tier-1 codes
are listed only where every tier-2 child is local.
"""

from __future__ import annotations

from typing import Literal

PlaceKind = Literal["visit", "comes_to_you"]

PLACE_NEEDS: dict[str, PlaceKind] = {
    # Housing
    "N-HOU-01": "visit",  # a place to sleep tonight
    "N-HOU-03": "comes_to_you",  # home repairs
    # Food
    "N-FOD": "visit",
    "N-FOD-01": "visit",
    "N-FOD-02": "visit",  # WIC offices
    "N-FOD-03": "visit",
    "N-FOD-04": "comes_to_you",  # meals delivered, or a meal site
    "N-FOD-05": "visit",
    "N-FOD-06": "visit",
    # Household essentials
    "N-ESS": "visit",
    "N-ESS-01": "visit",
    "N-ESS-02": "visit",
    "N-ESS-03": "visit",
    "N-ESS-04": "visit",
    # Phone and internet
    "N-COM-03": "visit",  # a computer or tablet to pick up
    # Health
    "N-HLT": "visit",
    "N-HLT-01": "visit",
    "N-HLT-03": "visit",
    "N-HLT-05": "visit",
    "N-HLT-06": "visit",
    "N-HLT-07": "visit",
    # Daily living and care
    "N-DLC": "comes_to_you",
    "N-DLC-01": "comes_to_you",
    "N-DLC-02": "visit",
    "N-DLC-03": "visit",
    "N-DLC-04": "visit",
    "N-DLC-06": "visit",
    # Mental health and addiction
    "N-MHS-03": "visit",
    # Family and community
    "N-REL-04": "visit",
    # Work and learning
    "N-WRK-01": "visit",
    # A homeless student liaison (McKinney-Vento) works for one school district: the help is
    # by phone, but which one is the person's depends on where they are.
    "N-LRN-01": "visit",
    "N-LRN-02": "visit",
    "N-LRN-03": "visit",
    "N-LRN-05": "visit",
    # Transportation
    "N-TRN": "comes_to_you",
    "N-TRN-01": "comes_to_you",
    "N-TRN-02": "visit",
    "N-TRN-04": "comes_to_you",
    # Legal and records
    "N-LEG-06": "visit",  # an ID office
    # Disaster
    "N-DIS": "visit",
    "N-DIS-01": "visit",
}


def needs_place(code: str) -> bool:
    """True when the help is at, or comes from, a place near the person."""
    return code in PLACE_NEEDS


def place_kind(code: str) -> PlaceKind | None:
    return PLACE_NEEDS.get(code)
