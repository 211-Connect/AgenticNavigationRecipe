"""The agent's tools: what the model sends, as Pydantic models and OpenAI-style schemas.

`update_case` comes from sune (`case_tool`). The other three are here. Code runs every one of
them (graph.py, the `tools` node): the model only asks.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from sune import URGENCY_CODES, Urgency, need_codes

SEARCH = "search_v2"
ASK = "ask_followups"
PRESENT = "present_plan"
FIND_PLACE = "find_place"
SET_PLACE = "set_place"


class SearchArgs(BaseModel):
    needs: list[str] = Field(
        default_factory=list,
        description="SUNE need codes this search is for, all at the same urgency. Empty to "
        "search by words only.",
    )
    urgency: Urgency = Field(default="U-X", description="One urgency level. U-X when unknown.")
    query: str = Field(
        description="2 to 6 words that name the help, not the person. No place names, no "
        "personal details, never a case note."
    )


class FindPlaceArgs(BaseModel):
    words: str = Field(
        description="The place exactly as the person said it: a county, a ZIP code, a city, "
        "or a street address. Never a guess."
    )


class SetPlaceArgs(BaseModel):
    id: str = Field(description="One id that find_place returned, the place the person meant.")


class AskArgs(BaseModel):
    program: str = Field(
        description="An OpenUI Lang program: FollowUps, Question, Choice, OwnWords only."
    )


class PresentArgs(BaseModel):
    message: str = Field(description="One or two short sentences to the person.")
    service_ids: list[str] | None = Field(
        default=None,
        description="The person's list for the active need: ids from the search results, best "
        "first, at most 10. It replaces the list on the page, so keep the ones that still fit "
        "and leave out the ones that no longer do. Leave out to list the newest results first. "
        "An empty list keeps the list as it is.",
    )
    nearby_ids: list[str] | None = Field(
        default=None,
        description="After a widened search: services near the person that are not an exact "
        "match for the need but may help or connect them with someone who can (general help, "
        "a broader need). Ids from the results, best first. service_ids then holds the exact "
        "matches, even far ones.",
    )
    lead: Literal["exact", "nearby"] = Field(
        default="exact",
        description="Which group the person sees first, from the kind of help: nearby when it "
        "has to be close (in-home or daily help, someone with no way to travel), exact when a "
        "call or one trip is fine.",
    )
    fit: Literal["good", "some", "none"] = Field(
        default="good",
        description="How well the services you list meet the active need, judged honestly from "
        "what each one does: good (they help with it), some (a few might, or they could refer "
        "the person on), none (none of them help with this need). With none, code widens the "
        "search once and you get new results to judge: leave refine out until then.",
    )
    refine: str | None = Field(
        default=None,
        description="Refining questions for the active need, in OpenUI Lang (the same library "
        "as ask_followups): 1 to 3. Narrowing first (who it is for, this week or ongoing, what "
        "fits them), then broadening (a need that often comes with this one: a safe place to "
        "sleep, rent, a job). Code shows them after the list, once per need, as \"We may be "
        "able to find better help\". Send them when you list services, unless the notes say "
        "this need's were offered already: then leave refine out.",
    )


def _tool(name: str, description: str, model: type[BaseModel]) -> dict[str, Any]:
    return {
        "type": "function",
        "function": {"name": name, "description": description, "parameters": model.model_json_schema()},
    }


def agent_tools() -> list[dict[str, Any]]:
    search = _tool(SEARCH, "Search the service directory (V2) for the active need.", SearchArgs)
    props = search["function"]["parameters"]["properties"]
    props["needs"]["items"]["enum"] = need_codes()
    props["urgency"]["enum"] = list(URGENCY_CODES)
    return [
        search,
        _tool(ASK, "Ask the person 1 to 3 short follow-up questions, as buttons to tap.", AskArgs),
        _tool(PRESENT, "Show services and send one or two sentences. Ends the turn.", PresentArgs),
        _tool(FIND_PLACE, "Look up a place the person named: counties, ZIP codes, cities, "
              "street addresses. A ZIP code is set at once.", FindPlaceArgs),
        _tool(SET_PLACE, "Set the person's place to one find_place result.", SetPlaceArgs),
    ]
