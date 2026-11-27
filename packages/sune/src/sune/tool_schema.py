"""The needs tool: what a model fills in from the conversation.

This is the piece a reader on another stack copies. `care_plan_tool()` is an OpenAI-style
function tool whose `code` fields are enums of the pinned SUNE codes, so a model cannot
invent a code. `sanitize` drops anything that still slips through.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from .vocabulary import UNKNOWN_NEED, Urgency, codes_of, is_need, need_codes, vocabulary

TOOL_NAME = "update_care_plan"
#: The agent loop's version: the same fields, no search queries (searches are their own tool).
CASE_TOOL_NAME = "update_case"
AccessWord = Literal["delivery", "evening", "weekend", "mobile"]


class CodeDetail(BaseModel):
    code: str
    #: The value of a characteristic, for example "Older adult (60+)" or a language code "es".
    value: str | None = None
    #: The detail behind the code, in a few words: "no car; works nights".
    detail: str | None = None


class NeedUpdate(BaseModel):
    code: str = Field(description="A SUNE need code. Only when you are confident.")
    urgency: Urgency = Field(default="U-X", description="U-X when the person did not say.")
    barriers: list[CodeDetail] = Field(default_factory=list, description="E-BAR-* codes.")
    replaces: str | None = Field(
        default=None,
        description="A need code you recorded earlier that this one corrects, when what you "
        "learned since (an answer, more detail) shows the first reading was wrong. The old "
        "need is taken off the case.",
    )


class GroupQuery(BaseModel):
    urgency: Urgency
    query: str = Field(
        description="2 to 6 words that name the help, not the person. Keep a named program "
        "or document exactly ('WIC office'). No place names, no personal details."
    )


class PlaceUpdate(BaseModel):
    label: str | None = Field(default=None, description="The place as the person said it.")
    zip: str | None = Field(default=None, description="A 5-digit ZIP code, only if stated.")


class CarePlanUpdate(BaseModel):
    """What the model read in the conversation so far. Send the full picture each time."""

    needs: list[NeedUpdate] = Field(default_factory=list)
    search_queries: list[GroupQuery] = Field(
        default_factory=list, description="One query per urgency level that has a need."
    )
    stance_direction: str | None = Field(default=None, description="An S-DIR-* code.")
    stance_relationship: str | None = Field(default=None, description="An S-REL-* code.")
    characteristics: list[CodeDetail] = Field(default_factory=list, description="E-* codes.")
    case_notes: list[str] = Field(
        default_factory=list,
        description="Only what no SUNE code holds. Short. Never sent to search.",
    )
    place: PlaceUpdate | None = None
    immediate_danger: bool = Field(
        default=False, description="True only for a risk to life or safety right now."
    )
    access_word: AccessWord | None = Field(
        default=None, description="For E-BAR-ACCESS only: the one word that fits its detail."
    )


def _set_enum(schema: dict[str, Any], model: str, field: str, values: list[str]) -> None:
    prop = schema["$defs"][model]["properties"][field] if model else schema["properties"][field]
    target = next((p for p in prop.get("anyOf", []) if p.get("type") == "string"), prop)
    target["enum"] = values


def care_plan_schema() -> dict[str, Any]:
    """The JSON Schema of `CarePlanUpdate`, with every code field closed to the pinned list."""
    schema = CarePlanUpdate.model_json_schema()
    _set_enum(schema, "NeedUpdate", "code", need_codes())
    _set_enum(schema, "", "stance_direction", codes_of("stance_direction"))
    _set_enum(schema, "", "stance_relationship", codes_of("stance_relationship"))
    return schema


def care_plan_tool() -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": TOOL_NAME,
            "description": "Record what the conversation says, as SUNE codes and case notes.",
            "parameters": care_plan_schema(),
        },
    }


def case_schema() -> dict[str, Any]:
    """`care_plan_schema` without `search_queries`, for an agent that searches with a tool."""
    schema = care_plan_schema()
    schema["properties"].pop("search_queries", None)
    # The place is its own tools (find_place, set_place), so it holds a Region id, not words.
    schema["properties"].pop("place", None)
    schema["description"] = (
        "What the conversation says, as SUNE codes and case notes. Send the full picture each time."
    )
    return schema


def case_tool() -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": CASE_TOOL_NAME,
            "description": "Record the case: needs, urgency per need, characteristics, barriers, "
            "case notes, place. Send the full picture each time.",
            "parameters": case_schema(),
        },
    }


def catalogue_text() -> str:
    """The vocabulary as prompt text: code, display name and plain meaning, one per line."""
    v = vocabulary()
    lines = ["NEEDS (tier 1, use when no specific code fits):"]
    lines += [f'{n["code"]}: {n["display"]}. {n["description"]}' for n in v["needs"]["tier1"]]
    lines.append("NEEDS (tier 2, prefer these):")
    lines += [f'{n["code"]}: {n["display"]}. {n["description"]}' for n in v["needs"]["tier2"]]
    lines.append("URGENCY:")
    lines += [f'{u["code"]}: {u["label"]}. {u["definition"]}' for u in v["urgency"]]
    lines.append("STANCE:")
    for section in ("stance_direction", "stance_relationship"):
        lines += [f'{s["code"]}: {s["label"]}. {s["definition"]}' for s in v[section]]
    lines.append("CHARACTERISTICS (code: label [values]):")
    lines += [
        f'{c["code"]}: {c["label"]} [{"; ".join(c["values"])}]'
        for c in v["characteristics"]
        if c["code"] != "E-LOC"
    ]
    lines.append("BARRIERS:")
    lines += [f'{b["code"]}: {b["label"]}. {b["definition"]}' for b in v["barriers"]]
    return "\n".join(lines)


def sanitize(update: CarePlanUpdate) -> CarePlanUpdate:
    """Drop codes that are not in the pinned vocabulary. A wrong code is a 400 on V2."""
    characteristic_codes = set(codes_of("characteristics"))
    barrier_codes = set(codes_of("barriers"))
    needs = []
    for need in update.needs:
        if need.code == UNKNOWN_NEED or not is_need(need.code):
            continue
        barriers = [b for b in need.barriers if b.code in barrier_codes]
        replaces = need.replaces if need.replaces and is_need(need.replaces) and need.replaces != need.code else None
        needs.append(need.model_copy(update={"barriers": barriers, "replaces": replaces}))
    return update.model_copy(
        update={
            "needs": needs,
            "characteristics": [
                c for c in update.characteristics if c.code in characteristic_codes
            ],
            "stance_direction": update.stance_direction
            if update.stance_direction in codes_of("stance_direction")
            else None,
            "stance_relationship": update.stance_relationship
            if update.stance_relationship in codes_of("stance_relationship")
            else None,
        }
    )
