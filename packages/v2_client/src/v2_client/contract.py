"""The `GET /v2/search` response and the pure rules a client applies to it.

Ported from Norse `v2-contract.ts`. Source of truth for the shape: Norse-API
`docs/openapi/v2-search.openapi.json` (a draft until the v2 ADR, ISS-2493). The models accept
unknown fields, so a field the API adds does not break a client that pinned this file.

Two question shapes are read:

* contract v2 (`V2_QUESTION_RULE_V1=true`): `type` is emergency | urgency | need and
  `placement` is popup | before_results | with_results.
* legacy: `type` is emergency | confirm_urgency | find_need | narrow, with `importance`.

`placement_of` and `canonical_type` are the two places that know the difference.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Parameter = Literal["needs", "passed_needs", "urgency"]
QuestionType = Literal["emergency", "urgency", "need"]
Placement = Literal["popup", "before_results", "with_results"]
NeedsGroup = Literal["all", "some", "none"]

#: The id of the one question a weak match asks (Norse-API ISS-2796).
NO_MATCH_ID = "no_match"
MAX_HOTLINES = 4


class _Open(BaseModel):
    model_config = ConfigDict(extra="allow")


class Option(_Open):
    label: str
    #: The URL parameter a pick of this option adds. None: the pick writes nothing.
    parameter: Parameter | None = None
    value: str | None = None
    description: str | None = None
    #: Services that match this option; None when the server did not count.
    results_count: int | None = None


class Hotline(_Open):
    label: str
    number: str


class Question(_Open):
    id: str
    type: str
    #: Absent on a legacy response; see `placement_of`.
    placement: Placement | None = None
    #: Legacy only; read by the fallback in `placement_of`.
    importance: Literal["critical", "high", "medium", "low"] | None = None
    stem: str
    #: The emergency question can have none: a caller `urgency=U-0`.
    options: list[Option] = Field(default_factory=list)
    multi_select: bool = False
    allow_other: bool = False
    none_of_these: bool = False
    #: Emergency question only.
    hotlines: list[Any] | None = None


class IntentNeed(_Open):
    value: str
    source: Literal["caller", "inferred"]
    state: Literal["use", "ask"]
    confidence: float | None = None


class IntentUrgency(_Open):
    value: str
    source: str
    state: str


class Intent(_Open):
    query: str | None = None
    needs: list[IntentNeed] = Field(default_factory=list)
    urgency: IntentUrgency | None = None


class Clarification(_Open):
    rules_version: str | None = None
    questions: list[Question]


class Hit(_Open):
    id: str = Field(alias="_id")
    source: dict[str, Any] = Field(default_factory=dict, alias="_source")
    #: Sent `needs=` codes this service covers. [] for none; None when no needs were sent.
    matched_needs: list[str] | None = None


class Hits(_Open):
    total: dict[str, Any] | int | None = None
    hits: list[Hit]


class SearchBody(_Open):
    hits: Hits


class SearchResponse(_Open):
    search: SearchBody
    intent: Intent = Field(default_factory=Intent)
    clarification: Clarification
    #: True when the text found no good match. Without `needs`: no results, and the one
    #: `no_match` question asks what the person needs. Never "no help exists".
    weak_match: bool = False
    model_version: str | None = None
    rules_version: str | None = None

    @property
    def hits(self) -> list[Hit]:
        return self.search.hits.hits

    @property
    def questions(self) -> list[Question]:
        return self.clarification.questions


class Pin(_Open):
    id: str
    name: str | None = None
    coordinates: list[float] = Field(default_factory=list)


class PinsResponse(_Open):
    total: int
    truncated: bool
    pins: list[Pin]


def is_v2_body(body: Any) -> bool:
    """A usable 200: a hit list and a question list.

    A body without `clarification` is a failed call, never "no danger question".
    """
    try:
        return isinstance(body["search"]["hits"]["hits"], list) and isinstance(
            body["clarification"]["questions"], list
        )
    except (KeyError, TypeError):
        return False


def total_of(response: SearchResponse) -> int:
    total = response.search.hits.total
    if isinstance(total, int):
        return total
    return int((total or {}).get("value", 0))


def canonical_type(type_: str | None) -> QuestionType:
    """Legacy type names count as the new ones."""
    if type_ == "emergency":
        return "emergency"
    if type_ in ("urgency", "confirm_urgency"):
        return "urgency"
    return "need"


def placement_of(q: Question) -> Placement:
    """Where a question shows: the API's `placement` when present.

    Fallback for the legacy shape: critical -> popup, high -> before_results, else with_results.
    """
    if q.placement:
        return q.placement
    if q.importance == "critical":
        return "popup"
    if q.importance == "high":
        return "before_results"
    return "with_results"


def is_legacy_question(q: Question) -> bool:
    return q.placement is None


def emergency_question_of(response: SearchResponse | None) -> Question | None:
    if response is None:
        return None
    return next((q for q in response.questions if canonical_type(q.type) == "emergency"), None)


def hotlines_of(q: Question | None) -> list[Hotline]:
    """The numbers to show with the emergency question, as V2 sent them.

    Trimmed; entries without a label and a number are dropped; at most 4. Nothing usable gives
    none: a client adds no numbers of its own to V2's list.
    """
    kept: list[Hotline] = []
    for item in (q.hotlines if q and isinstance(q.hotlines, list) else []):
        if not isinstance(item, dict):
            continue
        label, number = item.get("label"), item.get("number")
        if not isinstance(label, str) or not isinstance(number, str):
            continue
        if label.strip() and number.strip():
            kept.append(Hotline(label=label.strip(), number=number.strip()))
        if len(kept) == MAX_HOTLINES:
            break
    return kept


def is_weak_match(response: SearchResponse | None) -> bool:
    return bool(response and response.weak_match)


def no_match_question_of(response: SearchResponse | None) -> Question | None:
    if response is None:
        return None
    return next((q for q in response.questions if q.id == NO_MATCH_ID), None)


_PLACEMENT_ORDER: dict[str, int] = {"popup": 0, "before_results": 1, "with_results": 2}


def next_question_of(
    response: SearchResponse | None,
    asked: list[str] | tuple[str, ...] = (),
    placements: tuple[Placement, ...] | None = None,
) -> Question | None:
    """The question to show now: the first not yet asked, in the server's order.

    The server already sorts the emergency question first, then by priority.
    """
    if response is None:
        return None
    for q in response.questions:
        if q.id in asked:
            continue
        if placements and placement_of(q) not in placements:
            continue
        return q
    return None


def group_by_matched_needs(hits: list[Hit], selected_needs: list[str]) -> list[NeedsGroup | None]:
    """One group per hit, in the hits' order. It never reorders: the server order stays.

    None means "no group": no needs were selected, or the hit carries no `matched_needs`.
    """
    selected = set(selected_needs)
    groups: list[NeedsGroup | None] = []
    for hit in hits:
        if not selected or hit.matched_needs is None:
            groups.append(None)
            continue
        matched = selected.intersection(hit.matched_needs)
        groups.append("none" if not matched else "all" if matched == selected else "some")
    return groups


class Answer(BaseModel):
    """What one answer changes in the next URL. None means "leave that parameter as it is"."""

    needs: list[str] | None = None
    passed_needs: list[str] | None = None
    urgency: str | None = None


def answer_changes(
    question: Question,
    picked: list[str],
    needs: list[str],
    passed_needs: list[str],
) -> Answer:
    """The URL changes for one answer. Each picked option writes its own `parameter`.

    The need options left unpicked join `passed_needs`, so V2 does not offer them again. The
    `no_match` options are guesses, not areas the person turned down, so there they do not. A
    skip of a question with urgency options writes `U-X` ("not known").
    """
    chosen = [o for o in question.options if o.value in picked]
    new_needs = list(needs)
    passed = list(passed_needs)
    urgency: str | None = None
    for option in chosen:
        if option.parameter == "needs" and option.value:
            if option.value not in new_needs:
                new_needs.append(option.value)
            if option.value in passed:
                passed.remove(option.value)
        if option.parameter == "passed_needs" and option.value and option.value not in passed:
            passed.append(option.value)
        if option.parameter == "urgency":
            urgency = option.value
    need_options = [o for o in question.options if o.parameter == "needs"]
    is_no_match = question.id == NO_MATCH_ID
    if not is_no_match:
        for option in need_options:
            if option.value and option.value not in picked and option.value not in passed:
                passed.append(option.value)
    has_urgency = any(o.parameter == "urgency" for o in question.options)
    if has_urgency and urgency is None and not chosen:
        urgency = "U-X"
    touched_needs = bool(need_options) or any(o.parameter == "needs" for o in chosen)
    touched_passed = (not is_no_match and bool(need_options)) or any(
        o.parameter == "passed_needs" for o in chosen
    )
    return Answer(
        needs=new_needs if touched_needs else None,
        passed_needs=passed if touched_passed else None,
        urgency=urgency,
    )


_NONE_LABEL = re.compile(r"^none( of (these|the above))?$", re.I)
_NONE_VALUE = re.compile(r"^(none|none_of_these|no_match)$", re.I)


def visible_options(q: Question) -> list[Option]:
    """The options a client may draw. Only a legacy question carries a fake "None" option."""
    if not is_legacy_question(q):
        return list(q.options)
    return [
        o
        for o in q.options
        if not (_NONE_LABEL.match(o.label.strip()) or _NONE_VALUE.match(o.value or ""))
    ]
