"""The agent graph, with the scripted model and recorded V2 answers. No keys."""

from __future__ import annotations

import json
from urllib.parse import parse_qsl, urlsplit

import pytest
from care_plan_api.graph import FALLBACK_MESSAGE, SEARCH_LIMIT, STEP_LIMIT
from care_plan_api.models import CANNED_ACK
from care_plan_api.plan_ops import area_contains, rank_by_area, sune_map

from .support import NO_PLACE, SCENARIOS, CountingModel, Session, call, script, user_text

pytestmark = pytest.mark.usefixtures("v2_mock")

WIC = user_text("wic")
WIC_SEARCH = call("search_v2", needs=["N-FOD-02"], urgency="U-X", query="WIC office")
WIC_CASE = call("update_case", needs=[{"code": "N-FOD-02", "urgency": "U-X"}])


#: Scenario answers to code's place question that name only the place: code sets them.
PLACE_ONLY = {"99201", "98101", "King County"}

def params(url: str) -> dict[str, str]:
    return dict(parse_qsl(urlsplit(url).query))


async def play(name: str) -> Session:
    """A whole scenario: its words, its taps and its buttons, in order."""
    s = Session()
    for turn in SCENARIOS[name]["turns"]:
        if "plan_done" in turn:
            continue  # code starts it, after the add that covers every need
        if "next" in turn:
            await s.next_need()
        elif "skip_place" in turn:
            await s.skip_place()
        elif "taps" not in turn:
            await s.say(turn["user"])
        elif all(v.startswith("U-") for v in turn["taps"]):
            await s.tap_emergency(turn["taps"][0])
        else:
            await s.tap_followup(*turn["taps"])
    return s


async def test_one_need_at_a_time_the_first_search_is_for_the_active_need():
    s = Session()
    await s.say(user_text("veteran"))
    (search,) = s.calls("search")
    assert params(search["url"]) == {
        "query": "rent assistance veterans",
        "needs": "N-HOU-02",
        "urgency": "U-3",
        "clarify": "never",
        "limit": "10",
        "tenant_id": s.v2.tenant_id,
        "locale": "en",
    }
    # Every need is recorded; one is active, the rest wait in order.
    assert [(n.code, n.status) for n in s.plan.needs] == [("N-HOU-02", "active"), ("N-WRK-01", "waiting")]
    assert s.plan.focus == "N-HOU-02"
    assert [n.needs_place for n in s.plan.needs] == [False, True]
    # V2's echo is kept beside the value it searched.
    assert s.plan.needs[0].intent.source == "caller" and s.plan.needs[0].intent.state == "use"
    assert s.plan.needs[0].urgency_intent.source == "caller"
    # Only the active need's cards are drawn.
    assert [c["args"]["need_code"] for c in s.tool_calls("show_resources")] == ["N-HOU-02"]


async def test_next_need_asks_where_before_a_need_met_at_a_place_and_the_place_is_a_region():
    s = Session()
    await s.say(user_text("veteran"))
    steps, acks, calls = s.model.steps, s.model.acks, len(s.calls())
    await s.next_need()
    # Code asks, with no model call and no V2 call.
    (asked,) = s.tool_calls("ask_place")
    assert asked["args"]["need_code"] == "N-WRK-01" and asked["args"]["kind"] == "visit"
    assert "county, ZIP code or city" in asked["args"]["note"]
    assert (s.model.steps, s.model.acks, len(s.calls())) == (steps, acks, calls)
    assert [(n.code, n.status) for n in s.plan.needs] == [("N-HOU-02", "done"), ("N-WRK-01", "active")]

    await s.say("King County")
    lookup, outline = s.calls("place_lookup"), s.calls("place_outline")
    # Two lookups side by side: cities and counties, and every kind.
    assert sorted((params(c["url"]) for c in lookup), key=str) == sorted(
        [{"q": "King County", "types": "place,county", "limit": "5"}, {"q": "King County", "limit": "5"}], key=str)
    assert outline[0]["url"].endswith("/v1/internal/regions/county:53033")
    place = s.plan.place
    assert (place.label, place.region) == ("King County, WA", ["county:53033"])
    assert place.geometry["type"] == "Polygon" and place.attribution.startswith("County data")
    # The search waits for the place, then sends its id.
    search = params(s.calls("search")[-1]["url"])
    assert (search["needs"], search["region"]) == ("N-WRK-01", "county:53033")
    assert [c["args"]["need_code"] for c in s.tool_calls("show_resources")] == ["N-HOU-02", "N-WRK-01"]
    # The place question is asked once a need.
    assert len(s.tool_calls("ask_place")) == 1


async def test_a_need_the_person_picks_becomes_active_and_urgency_does_not_take_it_back():
    s = Session()
    await s.say(user_text("hospital"))
    await s.say("99201")
    assert s.plan.focus == "N-DLC-01"
    steps = s.model.steps
    # The walker (ongoing) waits behind two needs for today; the person picks it now.
    await s.act(type="focus_need", need_code="N-DLC-04")
    assert s.plan.focus == "N-DLC-04" and s.plan.focus_pinned
    assert {n.code: n.status for n in s.plan.needs}["N-DLC-01"] == "waiting"
    assert s.calls("search")[-1]["needs"] == ["N-DLC-04"]
    assert s.model.steps > steps
    # A later tap does not hand the focus back to the more urgent needs.
    await s.act(type="dismiss", resource_id="nothing")
    assert s.plan.focus == "N-DLC-04"
    # Next need clears the pin, and urgency orders the rest again.
    await s.next_need()
    assert s.plan.focus == "N-DLC-01" and not s.plan.focus_pinned


async def test_show_more_adds_the_next_page_to_the_end_of_the_list_with_no_model_call():
    s = Session()
    await s.say(user_text("veteran"))
    need = s.plan.need("N-HOU-02")
    before, steps = list(need.shown), s.model.steps
    await s.act(type="show_more", need_code="N-HOU-02")
    need = s.plan.need("N-HOU-02")
    # The same search, its next page: what is new joins the end; nothing already there moves.
    assert params(s.calls("search")[-1]["url"])["page"] == "2"
    assert params(s.calls("search")[-1]["url"])["query"] == "rent assistance veterans"
    assert need.shown[: len(before)] == before
    assert need.shown[len(before):] == ["fixture-101", "fixture-102", "fixture-103"]
    assert s.calls("search")[-1]["total"] == 8
    assert s.model.steps == steps


async def test_a_stale_copy_from_the_page_does_not_lose_the_place_or_the_needs():
    s = Session()
    await s.say(user_text("hospital"))
    stale = s.result["care_plan"]  # the page's copy, before the ZIP code
    await s.say("99201")
    assert s.plan.place.label
    place = s.plan.place.label
    # The next run starts from the page's older copy (AG-UI takes the page's state as input).
    await s.act(type="dismiss", resource_id="nothing", care_plan=stale)
    assert s.plan.place is not None and s.plan.place.label == place
    assert [n.code for n in s.plan.needs] == [n["code"] for n in stale["needs"]]


async def test_the_last_next_need_wraps_up_with_no_model_call():
    s = await play("veteran")
    steps = s.model.steps
    await s.next_need()
    assert s.plan.focus is None and {n.status for n in s.plan.needs} == {"done"}
    assert s.replies()[-1].startswith("That is every need you told me about")
    assert s.model.steps == steps


async def test_a_zip_code_is_set_at_once_and_needs_no_lookup():
    s = Session()
    await s.say(user_text("hospital"))
    assert s.calls("search") == []
    (asked,) = s.tool_calls("ask_place")
    assert (asked["args"]["need_code"], asked["args"]["kind"]) == ("N-DLC-01", "comes_to_you")
    await s.say("99201")
    assert s.calls("place_lookup") == []
    assert s.plan.place.region == ["zip:99201"] and s.plan.place.geometry
    # A Region's centroid is not where the person is: no point to measure from.
    assert s.plan.place.coords is None
    assert params(s.calls("search")[-1]["url"])["region"] == "zip:99201"


async def test_search_without_a_place_never_asks_again():
    s = Session()
    await s.say(user_text("wic"))
    assert len(s.tool_calls("ask_place")) == 1 and s.calls("search") == []
    await s.skip_place()
    assert s.plan.place_declined is True and s.plan.place is None
    search = params(s.calls("search")[-1]["url"])
    assert search["needs"] == "N-FOD-02" and "region" not in search
    assert len(s.tool_calls("ask_place")) == 1  # the first one only


async def test_a_plan_presented_without_a_search_still_asks_where():
    # Seen live (LangSmith, 2026-11-27): on "Where is the WIC office?" the model asked a
    # follow-up and presented with no search, so the place was never asked for.
    model = script(WIC, [WIC_CASE, call("ask_followups", program=(
        'root = FollowUps([q1], w)\nq1 = Question("Who is the WIC help for?", [c1, c2], false)\n'
        'c1 = Choice("Me", "me")\nc2 = Choice("My child", "child")\nw = OwnWords()')),
        call("present_plan", message="I can find the closest WIC office.")])
    s = Session(model)
    await s.say(WIC)
    assert s.calls("search") == []
    (asked,) = s.tool_calls("ask_place")
    assert asked["args"]["need_code"] == "N-FOD-02"
    # Asked once: the next turn's place gate does not ask again.
    assert "N-FOD-02" in (await s.state())["place_asked"]


async def test_a_county_name_two_states_share_is_the_one_the_services_are_in():
    # Seen live (LangSmith, 2026-11-27, twice): "King County" matched King County, TX and WA,
    # and the agent asked "Which King County?" though every service found was in WA.
    turns = [dict(t) for t in SCENARIOS["veteran"]["turns"]]
    turns[2] = {"user": "King County", "focus": "N-WRK-01",
                "steps": [[call("find_place", words="King County")],
                          [call("present_plan", message="Here is job help in King County.")]]}
    s = Session(CountingModel({"veteran": {"turns": turns}}))
    await s.say(user_text("veteran"))
    await s.next_need()
    await s.say("King County")
    assert s.plan.place is not None and s.plan.place.region == ["county:53033"]
    assert s.tool_calls("ask_followups") == []


async def test_the_notes_say_no_place_card_comes_for_help_by_phone_or_online():
    # Seen live (LangSmith, 2026-11-27, twice): for rent help (no place needed) the model said
    # "Pick your area on the place card", and no place card is ever drawn for it.
    s = Session()
    await s.say(user_text("veteran"))
    notes = [" ".join(str(m.content) for m in step.messages) for step in s.model.seen]
    assert any("code shows no place card" in n for n in notes)


async def test_the_notes_say_when_no_need_waits():
    # Seen live (LangSmith, 2026-11-27): on the last need the model said "tap Next need and
    # I'll keep going", with nothing left to go to.
    s = await play("hospital")
    last = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "No need waits after this one" in last
    first = " ".join(str(m.content) for m in s.model.seen[0].messages)
    assert "No need waits after this one" not in first


REFINE = (
    'root = FollowUps([q1, q2], w)\n'
    'q1 = Question("Who is the WIC help for?", [c1, c2], false)\n'
    'c1 = Choice("Me, I am pregnant", "pregnant")\nc2 = Choice("My child under 5", "child")\n'
    'q2 = Question("Do you have a safe place to sleep tonight?", [c3, c4], false)\n'
    'c3 = Choice("Yes", "housed")\nc4 = Choice("No", "N-HOU-01")\nw = OwnWords()'
)


def wic_with_refine() -> CountingModel:
    """WIC searched with no place, then a list with refining questions."""
    return script(WIC, [WIC_CASE, WIC_SEARCH], [call("present_plan", message="Here are WIC offices.", refine=REFINE)])


def refine_cards(s: Session) -> list[dict]:
    return [c["args"] for c in s.tool_calls("show_followups") if c["args"].get("purpose") == "refine"]


async def test_refining_questions_come_after_the_list_once_per_need():
    s = Session(wic_with_refine())
    await s.say(WIC, care_plan=NO_PLACE)
    (card,) = refine_cards(s)
    assert card["need_code"] == "N-FOD-02"
    assert [q["purpose"] for q in card["questions"]] == ["refine", "refine"]
    # Drawn after the list and the message: the list never waits on them.
    names = [c["name"] for c in s.tool_calls()]
    assert names.index("show_followups") > names.index("show_resources")
    assert (await s.state())["refine_offered"] == ["N-FOD-02"]
    # Once per need: the next list for the same need offers none (the result holds the whole
    # conversation, so still one card).
    await s.say(WIC, care_plan=NO_PLACE)
    assert len(refine_cards(s)) == 1


async def test_no_refining_questions_without_a_list_or_in_danger():
    words_only = script(WIC, [WIC_CASE], [call("present_plan", message="Tell me more.", refine=REFINE)])
    s = Session(words_only)
    await s.say(WIC, care_plan=NO_PLACE)
    assert refine_cards(s) == []
    unsafe = user_text("unsafe")
    danger = script(unsafe, [call("update_case", needs=[{"code": "N-SAF-01", "urgency": "U-X"}]),
                             call("search_v2", needs=["N-SAF-01"], urgency="U-0",
                                  query="domestic violence shelter safety planning")],
                    [call("present_plan", message="These can help tonight.", refine=REFINE)])
    s = Session(danger)
    await s.say(unsafe, care_plan={"danger": True})
    assert s.tool_calls("show_resources") and refine_cards(s) == []


async def test_a_refining_answer_reaches_the_agent_marked_as_refining():
    s = Session(wic_with_refine())
    await s.say(WIC, care_plan=NO_PLACE)
    await s.tap_followup("child")
    notes = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "Who is the WIC help for? (refining the list) -> My child under 5" in notes


def test_the_sune_map_around_a_need():
    around = sune_map("N-FOD-01")
    # Next door: the other needs of the same tier-1 category, not the need itself.
    assert "N-FOD-02" in around["next_door"] and "N-FOD-04" in around["next_door"]
    assert "N-FOD-01" not in around["next_door"]
    # More general: the category, then the general help code widens to.
    assert around["general"] == ["N-FOD", "N-ACC-02", "N-MON-01"]
    assert sune_map("N-ACC-02")["general"] == ["N-ACC", "N-MON-01"]  # never itself


async def test_the_step_that_lists_services_sees_the_sune_map():
    s = Session(wic_with_refine())
    await s.say(WIC, care_plan=NO_PLACE)
    notes = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "SUNE around N-FOD-02" in notes
    assert "N-FOD-01 Money for Food" in notes and "N-ACC-02 Someone to Help Me Through It" in notes


async def test_a_broadening_tap_on_a_need_code_adds_that_need_to_wait():
    s = Session(wic_with_refine())
    await s.say(WIC, care_plan=NO_PLACE)
    await s.tap_followup("N-HOU-01")
    shelter = s.plan.need("N-HOU-01")
    assert shelter is not None and shelter.origin == "answer"
    # One problem at a time: added in code, it waits; WIC stays the active need.
    assert s.plan.focus == "N-FOD-02" and shelter.status == "waiting"


async def test_adding_a_service_for_the_last_open_need_closes_with_an_exploring_question():
    explore = (
        'root = FollowUps([q1, q2], w)\n'
        'q1 = Question("Would ongoing help at home make things easier?", [c1, c2], false)\n'
        'c1 = Choice("Yes, help at home", "N-DLC-01")\nc2 = Choice("No, thank you", "none")\n'
        'q2 = Question("Is there anything else you are worried about for later?", [], false)\nw = OwnWords()'
    )
    model = script(WIC, [WIC_CASE, WIC_SEARCH], [call("present_plan", message="Here are WIC offices.")])
    model._turns["plan_done:N-FOD-02"] = {"steps": [[call(
        "present_plan", message="Your plan is ready. I can make it a PDF for you.", refine=explore)]]}
    s = Session(model)
    await s.say(WIC, care_plan=NO_PLACE)
    first = s.plan.need("N-FOD-02").shown[0]
    await s.act(type="add", resource_id=first, need_code="N-FOD-02")
    cards = [c["args"] for c in s.tool_calls("show_followups") if c["args"].get("purpose") == "explore"]
    assert len(cards) == 1 and cards[0]["need_code"] is None
    # A question with no choices is answered in the person's own words.
    assert [len(q["choices"]) for q in cards[0]["questions"]] == [2, 0]
    assert s.replies()[-1] == "Your plan is ready. I can make it a PDF for you."
    assert s.plan.ready is True
    # Once a conversation: another add closes nothing again.
    steps = s.model.steps
    await s.act(type="add", resource_id=s.plan.need("N-FOD-02").shown[1], need_code="N-FOD-02")
    assert s.model.steps == steps


async def test_no_closing_while_a_need_still_has_nothing():
    s = Session()
    await s.say(user_text("veteran"))
    rent = s.plan.need("N-HOU-02")
    steps = s.model.steps
    await s.act(type="add", resource_id=rent.shown[0], need_code="N-HOU-02")
    # Jobs waits with nothing added: an add is code only, no model call.
    assert s.model.steps == steps


async def test_yes_i_am_in_danger_searches_with_u0_and_shows_v2s_hotlines_in_code():
    # Seen live (LangSmith, 2026-11-27, 4 of 5 runs): after the U-0 tap the model presented the
    # same list without a search, so no U-0 search ran and V2's hotline card never came.
    turns = [dict(t) for t in SCENARIOS["unsafe"]["turns"]]
    turns[1] = {"taps": ["U-0"], "steps": [[call("present_plan", message="These people can help tonight.")]]}
    s = Session(CountingModel({"unsafe": {"turns": turns}}))
    await s.say(user_text("unsafe"))
    asked = (await s.state())["triage_question"]["id"]
    await s.tap_emergency("U-0")
    danger = [c for c in s.calls("search") if params(c["url"]).get("urgency") == "U-0"]
    assert danger and params(danger[0]["url"])["needs"] == "N-SAF-01"
    (card,) = [c["args"] for c in s.tool_calls("show_emergency")]
    assert card["replaces"] == asked and card["hotlines"]
    # The need says what the person said: the header reads "Immediate danger".
    assert s.plan.need("N-SAF-01").urgency == "U-0"


async def test_the_hotline_card_is_drawn_once_when_the_agent_searches_too():
    s = await play("unsafe")  # its tap turn searches with U-0 itself
    assert len(s.tool_calls("show_emergency")) == 1


KING_AREA = {"type": "Polygon", "coordinates": [[[-122.6, 47.1], [-121.0, 47.1], [-121.0, 47.8], [-122.6, 47.8], [-122.6, 47.1]]]}
KITSAP_AREA = {"type": "MultiPolygon", "coordinates": [[[[-123.0, 47.4], [-122.5, 47.4], [-122.5, 47.9], [-123.0, 47.9], [-123.0, 47.4]]]]}
SEATTLE_POINT = (-122.33, 47.61)


def test_a_point_is_in_a_service_area_or_not():
    assert area_contains(KING_AREA, SEATTLE_POINT) is True
    assert area_contains(KITSAP_AREA, SEATTLE_POINT) is False
    assert area_contains(None, SEATTLE_POINT) is None  # no area on the record: not known


def test_services_without_a_pin_that_do_not_serve_the_area_go_last():
    from sune import Resource

    pool = {
        "a": Resource(id="a", name="Kitsap only", virtual=True),
        "b": Resource(id="b", name="King and Pierce", virtual=True),
        "c": Resource(id="c", name="A shelter with a pin", coords=(-122.3, 47.6)),
        "d": Resource(id="d", name="No area on record", virtual=True),
    }
    areas = {"a": KITSAP_AREA, "b": KING_AREA}
    order = rank_by_area(["a", "b", "c", "d"], pool, areas, SEATTLE_POINT)
    # The agent's order stays, except that one known not to serve the area moves to the end.
    assert order == ["b", "c", "d", "a"]
    assert (pool["a"].serves_area, pool["b"].serves_area, pool["c"].serves_area, pool["d"].serves_area) == (
        False, True, None, None)
    # With no place yet, nothing moves and nothing is said.
    assert rank_by_area(["a", "b"], pool, areas, None) == ["a", "b"]


async def test_in_danger_the_area_is_offered_after_the_hotlines_never_waited_for():
    s = await play("unsafe")
    offers = [c["args"] for c in s.tool_calls("ask_place") if c["args"].get("optional")]
    assert len(offers) == 1
    assert "closest" in offers[0]["stem"].lower()
    # Results were never held back for it.
    names = [c["name"] for c in s.tool_calls()]
    assert names.index("show_resources") < names.index("ask_place")


async def test_a_clarifying_question_and_the_place_are_both_drawn_the_question_first():
    # Seen on the page (2026-11-27): "food" drew "What kind of food help?" and the place card,
    # and the page showed only the place. Both are drawn; the page shows both (story.tsx).
    words = user_text("vague")
    kind = ('root = FollowUps([q1], w)\nq1 = Question("What kind of food help do you need?", [c1, c2], false)\n'
            'c1 = Choice("Groceries this week", "groceries")\nc2 = Choice("Food stamps", "snap")\nw = OwnWords()')
    model = script(words, [call("update_case", needs=[{"code": "N-FOD-01", "urgency": "U-X"}]),
                           call("ask_followups", program=kind)],
                   [call("present_plan", message="Tap the answer above so I can find the right food help.")])
    s = Session(model)
    await s.say(words)
    names = [c["name"] for c in s.tool_calls() if c["name"] in ("show_followups", "ask_place")]
    assert names == ["show_followups", "ask_place"]


async def test_a_new_need_said_later_becomes_the_active_one():
    s = Session()
    await s.say(user_text("veteran"))
    await s.say(user_text("wic"))
    assert s.plan.focus == "N-FOD-02"
    assert {n.code: n.status for n in s.plan.needs} == {
        "N-HOU-02": "waiting", "N-WRK-01": "waiting", "N-FOD-02": "active",
    }
    # It is met at a place, so code asks where first.
    assert s.tool_calls("ask_place")[0]["args"]["need_code"] == "N-FOD-02"


async def test_a_search_for_a_waiting_need_from_the_same_message_is_not_run():
    text = user_text("veteran")
    model = script(
        text,
        [call("update_case", needs=[{"code": "N-HOU-02", "urgency": "U-3"}, {"code": "N-WRK-01", "urgency": "U-3"}]),
         call("search_v2", needs=["N-WRK-01"], urgency="U-3", query="job search help")],
        [call("present_plan", message="Ok.", service_ids=[])],
    )
    s = Session(model=model)
    await s.say(text)
    assert s.calls("search") == [] and s.plan.focus == "N-HOU-02"
    result = next(m.content for m in (await s.state())["scratch"] if m.type == "tool" and "not run" in m.content)
    assert "one need at a time" in result


async def test_a_more_urgent_need_takes_the_focus():
    from care_plan_api.plan_ops import refocus
    from sune import CarePlan, PlanNeed

    plan = CarePlan(needs=[PlanNeed(code="N-WRK-01", label="Jobs", urgency="U-3")])
    refocus(plan)
    plan.needs.append(PlanNeed(code="N-HOU-01", label="Tonight", urgency="U-1"))
    refocus(plan)
    assert plan.focus == "N-HOU-01" and plan.needs[0].status == "waiting"
    # Less urgent, later: it waits.
    plan.needs.append(PlanNeed(code="N-FOD-01", label="Food", urgency="U-3"))
    refocus(plan)
    assert plan.focus == "N-HOU-01"


async def test_cards_are_ui_tool_calls_and_the_message_stays_short():
    s = Session()
    await s.say(user_text("veteran"))
    cards = s.tool_calls("show_resources")
    assert [c["args"]["need_code"] for c in cards] == ["N-HOU-02"]
    first = cards[0]["args"]
    assert first["query"] == "rent assistance veterans"
    assert first["v2_url"].startswith("https://v2.test/norse-api/v2/search?")
    assert "test-key" not in first["v2_url"]
    resource = first["resources"][0]
    assert resource["phone"] and resource["directions_url"].startswith("https://www.google.com/maps/dir/")
    assert resource["attribution"].startswith("Washington 211")
    # The ack streams first; present_plan's sentences come after the cards.
    ack, message = s.replies()
    assert ack == CANNED_ACK and message.startswith("Thank you for your service")
    assert s.model.steps == 2  # update_case + search_v2, then present_plan


async def test_urgency_per_need_sets_the_order_one_need_at_a_time():
    s = await play("hospital")
    searches = [params(c["url"]) for c in s.calls("search")]
    assert [(c["needs"], c["urgency"]) for c in searches] == [
        ("N-DLC-01", "U-1"),
        ("N-FOD-04", "U-1"),
        ("N-DLC-04", "U-3"),
    ]
    assert {n.code: n.urgency for n in s.plan.needs} == {
        "N-DLC-01": "U-1", "N-FOD-04": "U-1", "N-DLC-04": "U-3",
    }
    assert s.plan.stance_relationship.code == "S-REL-CHILD"
    assert all(key in ("query", "needs", "urgency", "clarify", "region", "limit", "tenant_id", "locale")
               for c in searches for key in c)


async def test_every_call_sends_clarify_never_and_never_a_taxonomy():
    for name in SCENARIOS:
        s = await play(name)
        for c in s.calls("search") + s.calls("emergency_check"):
            p = params(c["url"])
            assert p.get("clarify") == "never", (name, p)
            assert "taxonomy" not in p and "N-X" not in p.get("needs", "")


async def test_the_emergency_question_comes_first_with_v2s_own_hotlines():
    s = Session()
    await s.say(user_text("unsafe"))
    names = [c["name"] for c in s.tool_calls()]
    assert names[0] == "ask_emergency" and "show_resources" in names
    question = s.tool_calls("ask_emergency")[0]["args"]
    assert question["placement"] == "popup"
    assert question["hotlines"] == [
        {"label": "Suicide and Crisis Lifeline", "number": "988"},
        {"label": "Emergency", "number": "911"},
    ]
    assert [o["value"] for o in question["options"]] == ["U-0", "U-1", "U-2"]
    # The agent's own search sent no urgency and drew no second question.
    assert "urgency" not in params(s.calls("search")[0]["url"])
    assert len(s.tool_calls("ask_emergency")) == 1


async def test_yes_i_am_in_danger_sends_u_0_and_shows_the_hotline_card():
    s = Session()
    await s.say(user_text("unsafe"))
    asked = s.tool_calls("ask_emergency")[0]["args"]["id"]
    steps = s.model.steps
    await s.tap_emergency("U-0")
    assert s.plan.danger is True
    assert params(s.calls("search")[-1]["url"])["urgency"] == "U-0"
    (card,) = s.tool_calls("show_emergency")
    assert [h["number"] for h in card["args"]["hotlines"]] == ["988", "911"]
    assert card["args"]["placement"] == "popup" and card["args"]["replaces"] == asked
    # The hotline card comes before this run's cards.
    names = [c["name"] for c in s.tool_calls()]
    assert names.index("show_emergency") < len(names) - 1 - names[::-1].index("show_resources")
    # A tap is not a message: no ack, no triage.
    assert len(s.calls("emergency_check")) == 1 and s.model.acks == 1
    assert s.model.steps == steps + 2


async def test_when_the_model_hears_danger_it_sends_u_0_and_shows_hotlines_without_asking():
    text = user_text("unsafe")
    model = script(
        text,
        [call("update_case", needs=[{"code": "N-SAF-01", "urgency": "U-X"}], immediate_danger=True),
         call("search_v2", needs=["N-SAF-01"], urgency="U-X", query="domestic violence shelter safety planning")],
        [call("present_plan", message="Here is help.")],
    )
    s = Session(model=model)
    await s.say(text)
    assert params(s.calls("search")[0]["url"])["urgency"] == "U-0"
    # Triage drew its question before the model heard the danger; V2's hotline card closes it.
    (asked,) = s.tool_calls("ask_emergency")
    (card,) = s.tool_calls("show_emergency")
    assert card["args"]["stem"] == "If you are in danger, call now."
    assert card["args"]["replaces"] == asked["args"]["id"]


async def test_triage_sends_the_persons_own_words_once_per_message():
    s = Session()
    text = user_text("dialysis")
    await s.say(text)
    (check,) = s.calls("emergency_check")
    assert params(check["url"]) == {
        "query": text, "clarify": "never", "limit": "1",
        "tenant_id": s.v2.tenant_id, "locale": "en",
    }
    (asked,) = s.tool_calls("ask_emergency")
    assert asked["args"]["placement"] == "before_results"
    await s.tap_emergency("U-1")
    assert len(s.calls("emergency_check")) == 1
    assert s.plan.danger is False and s.tool_calls("show_emergency") == []
    assert "The safety question: No, I am safe, I need help today" in (await s.state())["answers"]


async def test_a_skipped_emergency_question_costs_no_model_call():
    s = Session()
    await s.say(user_text("unsafe"))
    steps, calls = s.model.steps, len(s.calls())
    await s.tap_emergency(None)
    assert (s.model.steps, len(s.calls())) == (steps, calls)
    assert s.plan.danger is False


async def test_when_the_model_is_not_confident_it_asks_in_its_own_words():
    s = Session()
    await s.say(user_text("vague"))
    assert s.calls("search") == []
    (drawn,) = s.tool_calls("show_followups")
    (question,) = drawn["args"]["questions"]
    assert question["id"] == "fq-1" and question["stem"] == "What do you need help with most?"
    assert [c["value"] for c in question["choices"]] == ["food", "housing", "utilities", "job"]
    # The program the page gets is code's rewrite, with the own-words box.
    assert drawn["args"]["ui"].startswith("root = FollowUps([q1], w)") and "OwnWords()" in drawn["args"]["ui"]

    await s.tap_followup("food")
    # The agent was told the answer, and the tap ran no triage.
    notes = next(m.content for m in s.model.seen[-1].messages if str(m.content).startswith("[Notes"))
    assert "What do you need help with most? -> Money for food" in notes
    assert len(s.calls("emergency_check")) == 1
    # Food is met at a place: code asks where before it searches.
    assert s.calls("search") == [] and s.tool_calls("ask_place")[0]["args"]["need_code"] == "N-FOD-01"
    await s.say("99201")
    assert params(s.calls("search")[-1]["url"])["needs"] == "N-FOD-01"
    assert [c["args"]["need_code"] for c in s.tool_calls("show_resources")] == ["N-FOD-01"]


async def test_typed_words_are_a_new_message_and_are_checked_again():
    s = Session()
    await s.say(user_text("vague"))
    await s.say(user_text("unsafe"))
    checks = [params(c["url"])["query"] for c in s.calls("emergency_check")]
    assert checks == [user_text("vague"), user_text("unsafe")]
    assert s.model.acks == 2


async def test_add_dismiss_and_remove_cost_no_model_call_and_no_v2_call():
    s = Session()
    await s.say(user_text("veteran"))
    home = s.plan.need("N-HOU-02")
    shared, other = home.candidates[0].id, home.candidates[2].id
    v2_calls, steps, acks = len(s.calls()), s.model.steps, s.model.acks

    await s.act(type="add", resource_id=shared, need_code="N-HOU-02")
    assert [r.id for r in s.plan.need("N-HOU-02").resources] == [shared]
    assert s.plan.need("N-WRK-01").resources == []

    await s.act(type="dismiss", resource_id=other)
    assert other in s.plan.dismissed
    assert other not in [c.id for n in s.plan.needs for c in n.candidates]

    await s.act(type="remove", resource_id=shared, need_code="N-HOU-02")
    assert s.plan.need("N-HOU-02").resources == []

    assert (len(s.calls()), s.model.steps, s.model.acks) == (v2_calls, steps, acks)
    assert s.result["actions"] == []
    # A card tap never moves the focus.
    assert s.plan.focus == "N-HOU-02"


async def test_held_card_taps_and_answers_go_in_one_run():
    s = Session()
    await s.say(user_text("dialysis"))
    first = s.plan.need("N-HOU-05").candidates[0].id
    question = (await s.state())["triage_question"]["id"]
    # During the run the person added a card and answered the safety question: one input.
    await s.tap(
        {"kind": "emergency", "question_id": question, "picked": ["U-1"]},
        actions=[{"type": "add", "resource_id": first, "need_code": "N-HOU-05"}],
    )
    assert [r.id for r in s.plan.need("N-HOU-05").resources] == [first]
    assert s.result["taps"] == [] and s.result["actions"] == []


async def test_a_dismissed_resource_stays_hidden_from_later_results():
    s = Session()
    await s.say(user_text("veteran"))
    gone = s.plan.needs[0].candidates[0].id
    await s.act(type="dismiss", resource_id=gone)
    await s.say(user_text("veteran"))  # the same search again
    assert gone not in [c.id for n in s.plan.needs for c in n.candidates]


# ---- what code checks, whatever the model sends ----


async def test_a_service_id_that_no_search_returned_is_never_shown():
    model = script(WIC, [WIC_CASE, WIC_SEARCH],
                   [call("present_plan", message="Here.", service_ids=["made-up-1", "fixture-wic-2"])])
    s = Session(model=model)
    await s.say(WIC, care_plan=NO_PLACE)
    shown = [r["id"] for c in s.tool_calls("show_resources") for r in c["args"]["resources"]]
    known = [c.id for c in s.plan.need("N-FOD-02").candidates]
    assert "made-up-1" not in shown and set(shown) <= set(known)
    result = (await s.state())["scratch"][-1].content
    assert "made-up-1" in result


async def test_follow_ups_outside_the_library_or_the_rules_are_dropped():
    bad = [
        'root = FollowUps([Question("Are you in danger right now?", [Choice("Yes", "y"), Choice("No", "n")], false)])',
        'root = FollowUps([Question("Want me to call 211 for you?", [Choice("Yes", "y"), Choice("No", "n")], false)])',
        'root = FollowUps([Question("What is your immigration status?", [Choice("A", "a"), Choice("B", "b")], false)])',
        'root = Card("Pick one")',
        'root = FollowUps([q1])\nq1 = Question("Only one?", [Choice("A", "a")], false)',
    ]
    model = script(WIC, [call("ask_followups", program=p) for p in bad], [call("present_plan", message="Ok.")])
    s = Session(model=model)
    await s.say(WIC, care_plan=NO_PLACE)
    assert s.tool_calls("show_followups") == []
    results = [m.content for m in (await s.state())["scratch"] if m.type == "tool"]
    assert len(results) == len(bad) + 1 and all(r.startswith("dropped") for r in results[: len(bad)])


async def test_at_most_three_follow_up_questions_per_turn():
    three = "\n".join([
        "root = FollowUps([q1, q2, q3], w)",
        *[f'q{i} = Question("Question {"abc"[i - 1]}?", [Choice("Yes", "y"), Choice("No", "n")], false)' for i in (1, 2, 3)],
        "w = OwnWords()",
    ])
    model = script(WIC, [call("ask_followups", program=three)], [call("ask_followups", program=three)],
                   [call("present_plan", message="Ok.", service_ids=[])])
    s = Session(model=model)
    await s.say(WIC, care_plan=NO_PLACE)
    (drawn,) = s.tool_calls("show_followups")
    assert len(drawn["args"]["questions"]) == 3


async def test_at_most_four_searches_and_six_steps_then_code_presents():
    model = script(WIC, *[[WIC_CASE, WIC_SEARCH, WIC_SEARCH]] * 10)  # never presents
    s = Session(model=model)
    await s.say(WIC, care_plan=NO_PLACE)
    assert len(s.calls("search")) == SEARCH_LIMIT
    assert s.model.steps == STEP_LIMIT
    # The limit reached, code presents what it has, with its own words.
    assert [c["args"]["need_code"] for c in s.tool_calls("show_resources")] == ["N-FOD-02"]
    assert s.replies()[-1] == FALLBACK_MESSAGE


async def test_a_message_with_a_phone_number_is_replaced():
    model = script(WIC, [WIC_CASE, WIC_SEARCH], [call("present_plan", message="Call 555-0100 now.")])
    s = Session(model=model)
    await s.say(WIC, care_plan=NO_PLACE)
    assert s.replies()[-1] == FALLBACK_MESSAGE


async def test_no_case_note_text_reaches_any_search_query():
    for name, scenario in SCENARIOS.items():
        s = await play(name)
        text = scenario["turns"][0]["user"]
        notes = [n.text.lower() for n in s.plan.case_notes]
        for c in s.calls("search"):
            query = params(c["url"]).get("query", "").lower()
            assert query != text.lower(), name
            assert len(query.split()) <= 8, (name, query)
            for note in notes:
                assert note not in query, (name, note, query)
        # The one call that carries the person's words is triage, once per typed message: not
        # for an answer to the place question that only names the place (V2 asks its safety
        # question even for a ZIP code).
        typed = [t["user"] for t in scenario["turns"] if "user" in t and t["user"] not in PLACE_ONLY]
        assert [params(c["url"])["query"] for c in s.calls("emergency_check")] == typed


async def test_a_model_that_writes_a_case_note_into_the_query_is_overruled(v2_mock, fixtures):
    model = script(
        WIC,
        [call("update_case", needs=[{"code": "N-FOD-02"}], case_notes=["Lost her job at the cannery last month"]),
         call("search_v2", needs=["N-FOD-02"], query="lost her job at the cannery")],
        [call("present_plan", message="Here.")],
    )
    fixtures = dict(fixtures)
    fixtures["leaky"] = {
        "request": {"query": "Food Stamps and WIC", "needs": "N-FOD-02", "clarify": "never", "limit": "10"},
        "status": 200,
        "body": fixtures["wic_search"]["body"],
    }
    from care_plan_api.offline import replay

    v2_mock.routes.clear()
    v2_mock.route(host="v2.test").mock(side_effect=replay(fixtures, strict=True))
    s = Session(model=model)
    await s.say(WIC, care_plan=NO_PLACE)
    (search,) = s.calls("search")
    assert params(search["url"])["query"] == "Food Stamps and WIC"
    assert "cannery" not in search["url"]


# ---- asked once, listed once ----


async def test_the_safety_question_is_asked_once_a_conversation():
    s = Session()
    await s.say(user_text("unsafe"))
    await s.tap_emergency("U-2")
    drawn = len(s.tool_calls("ask_emergency"))
    # V2 sends its question again for the next words (live, it does even for a ZIP code).
    await s.say(user_text("dialysis"))
    assert len(s.calls("emergency_check")) == 2  # still checked: V2 sees every message
    assert len(s.tool_calls("ask_emergency")) == drawn  # but not drawn again


async def test_a_skipped_safety_question_is_not_asked_again_either():
    s = Session()
    await s.say(user_text("unsafe"))
    await s.tap_emergency(None)
    await s.say(user_text("dialysis"))
    assert len(s.tool_calls("ask_emergency")) == 1


async def test_follow_ups_about_the_place_or_asked_before_are_dropped():
    first = "\n".join([
        "root = FollowUps([q1, q2], w)",
        'q1 = Question("Does she live alone?", [c1, c2], false)',
        'q2 = Question("Where does your mom live?", [c3, c4], false)',
        'c1 = Choice("Yes", "alone")', 'c2 = Choice("No", "not_alone")',
        'c3 = Choice("In the city", "city")', 'c4 = Choice("Out of town", "town")',
        "w = OwnWords()",
    ])
    again = first.replace("[q1, q2]", "[q1]").replace('q2 = Question("Where does your mom live?", [c3, c4], false)\n', "")
    model = script(WIC, [call("ask_followups", program=first)], [call("ask_followups", program=again)],
                   [call("present_plan", message="Ok.", service_ids=[])])
    s = Session(model=model)
    await s.say(WIC, care_plan=NO_PLACE)
    (drawn,) = s.tool_calls("show_followups")
    assert [q["stem"] for q in drawn["args"]["questions"]] == ["Does she live alone?"]
    results = [m.content for m in (await s.state())["scratch"] if m.type == "tool"]
    assert "1 dropped" in results[0] and results[1].startswith("dropped")


async def test_one_list_per_need_edited_in_place_never_drawn_twice():
    s = Session()
    await s.say(user_text("veteran"))
    (first,) = s.tool_calls("show_resources")
    shown = s.plan.need("N-HOU-02").shown
    assert shown == [r["id"] for r in first["args"]["resources"]]
    # The same search again: the list did not change, so nothing new is drawn.
    await s.say(user_text("veteran"))
    assert len(s.tool_calls("show_resources")) == 1
    assert s.plan.need("N-HOU-02").shown == shown


async def test_present_plan_reorders_and_trims_the_list():
    text = user_text("veteran")
    case = SCENARIOS["veteran"]["turns"][0]["steps"][0]
    model = script(text, case, [call("present_plan", message="Ok.",
                                     service_ids=["fixture-004", "fixture-002", "fixture-004", "made-up"])])
    s = Session(model=model)
    await s.say(text)
    assert s.plan.need("N-HOU-02").shown == ["fixture-004", "fixture-002"]
    # The pool keeps the rest: the agent can put one back later.
    assert len(s.plan.need("N-HOU-02").candidates) == 4


async def test_a_virtual_service_says_so_and_has_no_pin_or_directions():
    s = await play("vague")
    online = next(c for c in s.plan.need("N-FOD-01").candidates if c.id == "fixture-031")
    assert online.virtual is True and online.coords is None and online.address is None
    assert online.directions_url is None
    assert online.location_note == "Services by phone and online only."
    # The model is told, so it can say "this one is by phone".
    results = [m.content for m in (await s.state())["scratch"] if m.type == "tool" and "fixture-031" in m.content]
    assert '"virtual": true' in results[0]
    # A service with a place is not marked.
    assert not s.plan.need("N-FOD-01").candidates[0].virtual


async def test_one_service_at_several_locations_is_one_entry_with_its_locations():
    s = Session()
    await s.say(user_text("wic"))
    await s.say("98101")
    need = s.plan.need("N-FOD-02")
    clinics = [c for c in need.candidates if c.name == "WIC Clinic"]
    assert [c.id for c in clinics] == ["fixture-020", "fixture-024"]
    assert clinics[0].service_key == clinics[1].service_key == "wic clinic|example health district"
    # The model reads one service with two locations, so it can ask which is easiest.
    result = next(m.content for m in (await s.state())["scratch"] if m.type == "tool" and "fixture-024" in m.content)
    entry = next(e for e in json.loads(result)["services"] if e["name"] == "WIC Clinic")
    assert [loc["id"] for loc in entry["locations"]] == ["fixture-020", "fixture-024"]


async def test_picking_a_location_costs_no_model_call_and_a_tapped_location_picks_too():
    s = Session()
    await s.say(user_text("wic"))
    await s.say("98101")
    steps, calls = s.model.steps, len(s.calls())
    await s.act(type="pick_location", resource_id="fixture-024", need_code="N-FOD-02")
    assert s.plan.need("N-FOD-02").picked == {"wic clinic|example health district": "fixture-024"}
    assert (s.model.steps, len(s.calls())) == (steps, calls)
    # The same through the agent's follow-up: a tap on a location id picks it in code.
    s.model._turns["taps:fixture-020"] = {"taps": ["fixture-020"], "steps": [[call("present_plan", message="Ok.", service_ids=[])]]}
    followups = dict((await s.state()).get("followups") or {})
    followups["fq-9"] = {"id": "fq-9", "stem": "Which one is easiest for you to get to?", "multi": False,
                         "choices": [{"label": "Olympia", "value": "fixture-020"}, {"label": "Seattle", "value": "fixture-024"}]}
    await s.tap({"kind": "followup", "question_id": "fq-9", "picked": ["fixture-020"]}, followups=followups)
    assert s.plan.need("N-FOD-02").picked == {"wic clinic|example health district": "fixture-020"}


# ---- widening a search that found nothing, and the signals it leaves ----

MOVING = "I need help moving into my new apartment"
MOVING_CASE = call("update_case", needs=[{"code": "N-TRN-04", "urgency": "U-X"}])
MOVING_SEARCH = call("search_v2", needs=["N-TRN-04"], urgency="U-X", query="movers")
SEATTLE = {"place": {"label": "98119 — Seattle, WA", "region": ["zip:98119"]}}


def _answer(fixtures, name, request, matched):
    """A V2 answer for one request: the rent fixture's hits, with these matched_needs."""
    body = json.loads(json.dumps(fixtures["veteran_search_rent"]["body"]))
    for hit in body["search"]["hits"]["hits"]:
        hit["matched_needs"] = list(matched)
    return name, {"request": request, "status": 200, "body": body}


@pytest.fixture
def moving_fixtures(fixtures):
    added = dict([
        _answer(fixtures, "t_moving_zip", {"query": "movers", "needs": "N-TRN-04", "clarify": "never",
                                            "region": "zip:98119", "limit": "10"}, []),
        _answer(fixtures, "t_moving_anywhere", {"query": "movers", "needs": "N-TRN-04", "clarify": "never",
                                                 "limit": "10"}, []),
        _answer(fixtures, "t_moving_broad", {"needs": "N-TRN", "clarify": "never", "region": "zip:98119",
                                             "limit": "10"}, []),
        _answer(fixtures, "t_moving_general", {"needs": "N-ACC-02,N-MON-01", "clarify": "never",
                                               "region": "zip:98119", "limit": "10"}, []),
        _answer(fixtures, "t_moving_check", {"query": MOVING, "clarify": "never", "limit": "1"}, []),
    ])
    fixtures.update(added)
    yield fixtures
    for name in added:
        fixtures.pop(name, None)


async def test_a_search_that_finds_nothing_is_widened_in_code_and_recorded(moving_fixtures):
    # Nothing near 98119; farther out, a mover is there (a service the first search did not have).
    far = moving_fixtures["t_moving_anywhere"]["body"]["search"]["hits"]["hits"][0]
    far["matched_needs"] = ["N-TRN-04"]
    far["_id"] = far["_source"]["id"] = "far-mover"
    s = Session(model=script(MOVING, [MOVING_CASE, MOVING_SEARCH], [call("present_plan", message="Here is help.")]))
    await s.say(MOVING, care_plan=SEATTLE)
    searches = [(p["needs"], p.get("region")) for p in map(params, (c["url"] for c in s.calls("search")))]
    # The first search, then both ways at once, each one boundary at a time: the need near the
    # person (broader, then general), and the same need farther out.
    assert searches[0] == ("N-TRN-04", "zip:98119")
    assert sorted(searches[1:]) == sorted([("N-TRN", "zip:98119"), ("N-ACC-02,N-MON-01", "zip:98119"), ("N-TRN-04", None)])
    (signal,) = s.plan.signals
    assert (signal.kind, signal.need_code, signal.place) == ("widened", "N-TRN-04", "98119 — Seattle, WA")
    assert "area: 98119 — Seattle, WA → anywhere" in signal.steps
    # What the wider area found is marked: the right kind of help, farther away.
    need = s.plan.need("N-TRN-04")
    assert {c.found_by for c in need.candidates} >= {"area"}
    assert any(n.text.startswith("Found by widening: ") for n in s.plan.case_notes)
    # The need keeps its own search; what the wider ones found joins its pool, marked.
    assert s.plan.need("N-TRN-04").v2_url == s.calls("search")[0]["url"]
    assert "far-mover" in {c.id for c in s.plan.need("N-TRN-04").candidates}


async def test_nothing_even_after_widening_is_a_possible_service_gap(moving_fixtures):
    s = Session(model=script(MOVING, [MOVING_CASE, MOVING_SEARCH], [call("present_plan", message="Here is help.")]))
    await s.say(MOVING, care_plan=SEATTLE)
    # Both ways, each to its end: the broader need and general help near the person (no
    # words), and the same need anywhere.
    searches = [(p["needs"], p.get("region"), p.get("query")) for p in map(params, (c["url"] for c in s.calls("search")))]
    assert searches[0] == ("N-TRN-04", "zip:98119", "movers")
    assert sorted(searches[1:], key=str) == sorted([
        ("N-TRN", "zip:98119", None), ("N-ACC-02,N-MON-01", "zip:98119", None), ("N-TRN-04", None, "movers")], key=str)
    (signal,) = s.plan.signals
    assert signal.kind == "service_gap"
    assert signal.steps == ["need: Help Moving My Things → Transportation", "need: Help Moving My Things → general help",
                            "area: 98119 — Seattle, WA → anywhere"]
    note = next(n.text for n in s.plan.case_notes if n.text.startswith("Possible service gap"))
    assert "98119" in note
    # What came back first is still listed, as a place that may refer them on.
    assert s.plan.need("N-TRN-04").v2_url == s.calls("search")[0]["url"]



# ---- the model judges the results; a wrong first reading is corrected ----

async def test_when_the_model_finds_none_that_help_code_widens_once_and_it_judges_again(moving_fixtures):
    # V2 calls these a match for N-TRN-04; the model reads them and says none help.
    for hit in moving_fixtures["t_moving_zip"]["body"]["search"]["hits"]["hits"]:
        hit["matched_needs"] = ["N-TRN-04"]
    s = Session(model=script(MOVING, [MOVING_CASE, MOVING_SEARCH],
                             [call("present_plan", message="Nothing yet.", fit="none")],
                             [call("present_plan", message="These may help.", fit="some")]))
    await s.say(MOVING, care_plan=SEATTLE)
    searches = [params(c["url"]) for c in s.calls("search")]
    # The search near the person, then code's wider ones, both ways at once.
    pairs = [(p["needs"], p.get("region")) for p in searches]
    assert pairs[0] == ("N-TRN-04", "zip:98119") and len(pairs) > 1
    (signal,) = s.plan.signals
    assert (signal.kind, signal.judged_by) == ("widened", "agent")
    assert s.replies()[-1] == "These may help."


async def test_none_that_help_even_after_widening_is_a_service_gap_the_agent_judged(moving_fixtures):
    for hit in moving_fixtures["t_moving_zip"]["body"]["search"]["hits"]["hits"]:
        hit["matched_needs"] = ["N-TRN-04"]
    s = Session(model=script(MOVING, [MOVING_CASE, MOVING_SEARCH],
                             [call("present_plan", message="Nothing yet.", fit="none")],
                             [call("present_plan", message="Nothing here fits.", fit="none")]))
    await s.say(MOVING, care_plan=SEATTLE)
    (signal,) = s.plan.signals
    assert (signal.kind, signal.judged_by) == ("service_gap", "agent")
    assert signal.steps == ["need: Help Moving My Things → Transportation", "need: Help Moving My Things → general help",
                            "area: 98119 — Seattle, WA → anywhere"]
    # Widened once only: the first search and the three wider ones.
    assert len(s.calls("search")) == 4


async def test_a_wrong_first_reading_is_corrected_not_kept_beside_the_right_one(moving_fixtures):
    second = "I already have the apartment, I need people to move my things"
    moving_fixtures["t_second_check"] = {"request": {"query": second, "clarify": "never", "limit": "1"},
                                         "status": 200, "body": moving_fixtures["t_moving_check"]["body"]}
    model = CountingModel({"test": {"turns": [
        {"user": MOVING, "steps": [[call("update_case", needs=[{"code": "N-HOU-01", "urgency": "U-X"}])],
                                   [call("present_plan", message="Let us find you a place.")]]},
        {"user": second, "steps": [[call("update_case", needs=[{"code": "N-TRN-04", "urgency": "U-X", "replaces": "N-HOU-01"}])],
                                   [call("present_plan", message="Got it: help moving.")]]},
    ]}})
    s = Session(model=model)
    await s.say(MOVING, care_plan=NO_PLACE)
    assert [n.code for n in s.plan.needs] == ["N-HOU-01"]
    await s.say(second)
    assert [n.code for n in s.plan.needs] == ["N-TRN-04"]
    assert s.plan.focus == "N-TRN-04"
    (signal,) = s.plan.signals
    assert signal.kind == "reassessed" and signal.judged_by == "agent"
    assert signal.steps[0].endswith("→ Help Moving My Things")
    assert any(n.text.startswith("Reassessed the need: ") for n in s.plan.case_notes)
    moving_fixtures.pop("t_second_check", None)


def test_next_need_goes_past_a_need_that_already_has_a_service_in_the_plan():
    from care_plan_api.plan_ops import advance
    from sune import CarePlan, PlanNeed, Resource

    plan = CarePlan(needs=[
        PlanNeed(code="N-TRN-04", label="Help Moving My Things", status="active"),
        PlanNeed(code="N-HOU-01", label="Finding a Place to Live", status="waiting",
                 resources=[Resource(id="r1", name="Housing help")]),
        PlanNeed(code="N-MON-02", label="Money When I Can't Work", status="waiting"),
    ], focus="N-TRN-04")
    plan = advance(plan)
    # Past the need that is covered, to the one that is not.
    assert plan.focus == "N-MON-02"
    # And when every need left is covered, Next finishes.
    plan.need("N-MON-02").resources = [Resource(id="r2", name="Money help")]
    plan = advance(plan)
    assert plan.focus is None and {n.status for n in plan.needs} == {"done"}



async def test_the_agent_presents_the_exact_match_and_the_nearby_help_as_two_groups(moving_fixtures):
    for hit in moving_fixtures["t_moving_zip"]["body"]["search"]["hits"]["hits"]:
        hit["matched_needs"] = ["N-TRN-04"]
    first = [h["_id"] for h in moving_fixtures["t_moving_zip"]["body"]["search"]["hits"]["hits"]]
    s = Session(model=script(MOVING, [MOVING_CASE, MOVING_SEARCH], [call(
        "present_plan", message="If you need something close, call the first one.",
        service_ids=first[:1], nearby_ids=first[1:3], lead="nearby")]))
    await s.say(MOVING, care_plan=SEATTLE)
    need = s.plan.need("N-TRN-04")
    assert (need.shown, need.nearby, need.lead) == (first[:1], first[1:3], "nearby")
    # An id that is not in the pool never reaches either group.
    s2 = Session(model=script(MOVING, [MOVING_CASE, MOVING_SEARCH], [call(
        "present_plan", message="Here.", service_ids=first[:1], nearby_ids=["made-up"], lead="nearby")]))
    await s2.say(MOVING, care_plan=SEATTLE)
    need = s2.plan.need("N-TRN-04")
    assert (need.nearby, need.lead) == ([], "exact")



async def test_a_city_name_is_a_city_set_at_once_not_five_zip_codes():
    """"seattle" alone: the typeahead's top five are Seattle ZIP codes, not the city. The
    city is asked for too, and the words name it exactly, so it is set with no question."""
    s = Session(model=script("seattle", [call("find_place", words="seattle")], [call("present_plan", message="Seattle it is.")]))
    await s.say("seattle", care_plan={"needs": []})
    assert (s.plan.place.label, s.plan.place.region) == ("Seattle, WA", ["place:5363000"])
    assert s.plan.place.geometry["type"] == "Polygon"
