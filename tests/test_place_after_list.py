"""The person's area, held in code once it is known (LangSmith, 2026-11-27).

"elementary school for homeless kid" was searched statewide; "in seattle" set the place, but
no search ran again. The model picked three near ones from the statewide list by name, and on
the next turn (a refining tap) it picked six, three of them across the state: "you took away
the geographic filter". And a corner card of refining questions beside a question already
open under the need left the person unsure which to answer first.
"""

from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

import pytest
from care_plan_api.plan_ops import keep_near, miles_from_place, searched_near, where_text
from sune import Place, Resource, needs_place

from .support import NO_PLACE, CountingModel, Session, call, user_text

pytestmark = pytest.mark.usefixtures("v2_mock")

WIC = user_text("wic")
WIC_CASE = call("update_case", needs=[{"code": "N-FOD-02", "urgency": "U-X"}])
WIC_SEARCH = call("search_v2", needs=["N-FOD-02"], urgency="U-X", query="WIC office")
REFINE = (
    'root = FollowUps([q1], w)\n'
    'q1 = Question("Who is the WIC help for?", [c1, c2], false)\n'
    'c1 = Choice("Me, I am pregnant", "pregnant")\nc2 = Choice("My child under 5", "child")\nw = OwnWords()'
)
SEATTLE = json.loads((Path(__file__).parents[1] / "fixtures/regions/place_5363000.json").read_text())["body"]["geometry"]


def params(url: str) -> dict[str, str]:
    return dict(parse_qsl(urlsplit(url).query))


def two_turns(*later: list[dict]) -> CountingModel:
    """WIC listed with no place, then "98101" with these steps."""
    return CountingModel({"t": {"turns": [
        {"user": WIC, "steps": [[WIC_CASE, WIC_SEARCH], [call("present_plan", message="Here are WIC offices.", refine=REFINE)]]},
        {"user": "98101", "steps": list(later)},
    ]}})


def searches(s: Session) -> list[dict]:
    return [params(c["url"]) for c in s.calls("search")]


async def test_a_place_given_after_the_list_searches_the_need_again_near_the_person():
    s = Session(two_turns([call("find_place", words="98101")], [call("present_plan", message="Here are the ones near you.")]))
    await s.say(WIC, care_plan=NO_PLACE)
    assert "region" not in searches(s)[-1]
    await s.say("98101")
    # Code searched again, with the place, without the model asking for it.
    assert searches(s)[-1] == {**searches(s)[0], "region": "zip:98101"}
    assert searched_near(s.plan.needs[0].v2_url)
    # The model heard it with the call that set the place, each service with where it is.
    notes = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "searched WIC" in notes or "again near 98101" in notes
    assert "Services found so far (id: name, where)" in notes
    # The Seattle office first, then the rest nearest first: held in code, not by the model.
    listed = {c.id: c for c in s.plan.need("N-FOD-02").candidates}
    shown = [listed[i] for i in s.plan.need("N-FOD-02").shown]
    assert shown[0].address.split(", ")[-2] == "Seattle"
    miles = [miles_from_place(r, s.plan.place) for r in shown]
    assert miles == sorted(miles)


async def test_a_list_presented_with_the_new_place_is_sent_back_to_pick_from_the_new_search():
    s = Session(two_turns(
        [call("find_place", words="98101"), call("present_plan", message="Here you go.")],
        [call("present_plan", message="Here are the ones near you.")],
    ))
    await s.say(WIC, care_plan=NO_PLACE)
    await s.say("98101")
    steps = s.model.seen[-1].messages
    sent_back = " ".join(str(m.content) for m in steps)
    assert "not presented" in sent_back and "again near 98101" in sent_back
    assert s.replies()[-1] == "Here are the ones near you."


async def test_refining_questions_wait_while_a_question_is_open_under_the_need():
    kind = ('root = FollowUps([q1], w)\nq1 = Question("Is this for you or your child?", [c1, c2], false)\n'
            'c1 = Choice("For me", "me")\nc2 = Choice("For my child", "child")\nw = OwnWords()')
    model = CountingModel({"t": {"turns": [{"user": WIC, "steps": [
        [WIC_CASE, WIC_SEARCH, call("ask_followups", program=kind)],
        [call("present_plan", message="Here are WIC offices.", refine=REFINE)],
    ]}]}})
    s = Session(model)
    await s.say(WIC, care_plan=NO_PLACE)
    cards = [c["args"] for c in s.tool_calls("show_followups")]
    assert [c.get("purpose", "clarify") for c in cards] == ["clarify"]
    # Not spent: the next list of this need can still offer them.
    assert (await s.state())["refine_offered"] == []


def test_a_school_liaison_is_the_persons_own_district():
    assert needs_place("N-LRN-01")


def pinned(rid: str, lng: float, lat: float, town: str, **extra) -> Resource:
    return Resource(id=rid, name=rid, coords=(lng, lat), address=f"1 Main St, {town}, WA 98000", **extra)


def test_the_area_is_held_in_code_near_first_far_ones_left_off():
    place = Place(label="Seattle, WA", region=["place:5363000"], geometry=SEATTLE)
    pool = {
        "spokane": pinned("spokane", -117.43, 47.66, "Spokane"),
        "seattle": pinned("seattle", -122.33, 47.58, "Seattle"),
        "federal-way": pinned("federal-way", -122.31, 47.30, "Federal Way"),
        "olympia": pinned("olympia", -122.9, 47.04, "Olympia"),
        "online": Resource(id="online", name="online", virtual=True),
        "widened": pinned("widened", -120.66, 47.6, "Leavenworth", found_by="area"),
    }
    order, left = keep_near(["spokane", "olympia", "federal-way", "online", "seattle", "widened"], pool, place)
    # Near ones (Federal Way is just past the line) keep the agent's order; then farther ones,
    # nearest first; far ones off the list, unless a widened search went farther on purpose.
    assert order == ["federal-way", "online", "seattle", "olympia", "widened"]
    assert left == ["spokane"]
    assert miles_from_place(pool["seattle"], place) == 0
    assert where_text(pool["seattle"], place) == "Seattle, in Seattle, WA"
    assert where_text(pool["federal-way"], place).startswith("Federal Way, ")
    assert where_text(pool["online"], place) == "phone or online"
    # No place: as the agent had it, and nothing measured.
    assert keep_near(["spokane", "seattle"], pool, None) == (["spokane", "seattle"], [])
    assert where_text(pool["spokane"], None) == "Spokane"


def test_nothing_near_keeps_the_far_ones_rather_than_an_empty_list():
    place = Place(label="Seattle, WA", region=["place:5363000"], geometry=SEATTLE)
    pool = {"spokane": pinned("spokane", -117.43, 47.66, "Spokane")}
    assert keep_near(["spokane"], pool, place) == (["spokane"], [])
