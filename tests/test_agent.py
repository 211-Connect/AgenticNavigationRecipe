"""Step 3: the agent graph, with the scripted model and recorded V2 answers. No keys."""

from __future__ import annotations

from urllib.parse import parse_qsl, urlsplit

import pytest

from sune import CarePlanUpdate, GroupQuery, NeedUpdate

from .support import SCENARIOS, CountingModel, Session, user_text

pytestmark = pytest.mark.usefixtures("v2_mock")


def params(url: str) -> dict[str, str]:
    return dict(parse_qsl(urlsplit(url).query))


async def test_needs_that_share_an_urgency_go_in_one_call():
    s = Session()
    await s.say(user_text("veteran"))
    (search,) = s.calls("search")
    assert params(search["url"]) | {} == {
        "query": "rent assistance job search help veterans",
        "needs": "N-HOU-02,N-WRK-01",
        "urgency": "U-3",
        "clarify": "never",
        "limit": "10",
        "tenant_id": s.v2.tenant_id,
        "locale": "en",
    }
    assert [n.code for n in s.plan.needs] == ["N-HOU-02", "N-WRK-01"]
    # V2's echo is kept beside each value.
    assert all(n.intent.source == "caller" and n.intent.state == "use" for n in s.plan.needs)
    assert s.plan.needs[0].urgency_intent.source == "caller"


async def test_a_resource_that_covers_several_needs_is_filed_under_each():
    s = Session()
    await s.say(user_text("veteran"))
    home, job = s.plan.needs
    both = "Veterans Housing and Employment Program"
    assert home.candidates[0].name == both and job.candidates[0].name == both
    assert home.candidates[0].matched_needs == ["N-HOU-02", "N-WRK-01"]
    # Each need only lists the services that cover it; the server order stays.
    assert "WorkSource Career Center" not in [c.name for c in home.candidates]
    assert "WorkSource Career Center" in [c.name for c in job.candidates]


async def test_cards_are_ui_tool_calls_and_the_reply_stays_short():
    s = Session()
    await s.say(user_text("veteran"))
    cards = s.tool_calls("show_resources")
    assert [c["args"]["need_code"] for c in cards] == ["N-HOU-02", "N-WRK-01"]
    first = cards[0]["args"]
    assert first["query"] == "rent assistance job search help veterans"
    assert first["v2_url"].startswith("https://v2.test/norse-api/v2/search?")
    assert "test-key" not in first["v2_url"]
    resource = first["resources"][0]
    assert resource["phone"] and resource["directions_url"].startswith("https://www.google.com/maps/dir/")
    assert resource["attribution"].startswith("Washington 211")
    assert len(s.replies()) == 1 and len(s.replies()[0].split(".")) <= 4


async def test_one_call_per_urgency_level():
    s = Session()
    await s.say(user_text("hospital"))
    searches = [params(c["url"]) for c in s.calls("search")]
    assert [(c["needs"], c["urgency"]) for c in searches] == [
        ("N-DLC-01,N-FOD-04", "U-1"),
        ("N-DLC-04", "U-3"),
    ]
    assert {n.code: n.urgency for n in s.plan.needs} == {
        "N-DLC-01": "U-1", "N-FOD-04": "U-1", "N-DLC-04": "U-3",
    }
    # Stance and characteristics are recorded and shown, but not sent.
    assert s.plan.stance_relationship.code == "S-REL-CHILD"
    assert all(key in ("query", "needs", "urgency", "clarify", "limit", "tenant_id", "locale")
               for c in searches for key in c)


async def test_agent_led_mode_sends_clarify_never_and_never_a_taxonomy():
    for name in ("veteran", "hospital", "dialysis", "wic", "unsafe"):
        s = Session()
        await s.say(user_text(name))
        for call in s.calls():
            p = params(call["url"])
            assert p.get("clarify") == "never", (name, p)
            assert "taxonomy" not in p and "N-X" not in p.get("needs", "")


async def test_the_emergency_question_comes_first_with_v2s_own_hotlines():
    s = Session()
    await s.say(user_text("unsafe"))
    question = await s.question()
    assert (question["kind"], question["placement"]) == ("emergency", "popup")
    assert question["hotlines"] == [
        {"label": "Suicide and Crisis Lifeline", "number": "988"},
        {"label": "Emergency", "number": "911"},
    ]
    assert [o["value"] for o in question["options"]] == ["U-0", "U-1", "U-2"]
    # Nothing was shown before it: no cards, no reply.
    assert s.tool_calls() == [] and s.replies() == []


async def test_yes_i_am_in_danger_sends_u_0_and_shows_the_hotline_card():
    s = Session()
    await s.say(user_text("unsafe"))
    await s.answer(picked=["U-0"])
    assert s.plan.danger is True
    assert params(s.calls("search")[-1]["url"])["urgency"] == "U-0"
    (card,) = s.tool_calls("show_emergency")
    assert [h["number"] for h in card["args"]["hotlines"]] == ["988", "911"]
    assert card["args"]["placement"] == "popup"
    # The hotline card is drawn before the resource cards.
    names = [c["name"] for c in s.tool_calls()]
    assert names.index("show_emergency") < names.index("show_resources")
    assert await s.question() is None
    assert s.model.reads == 1  # the tap cost no model call


async def test_when_the_model_hears_danger_it_sends_u_0_and_shows_hotlines_without_asking():
    class HearsDanger(CountingModel):
        async def read(self, transcript, plan, config):
            update = await super().read(transcript, plan, config)
            return update.model_copy(update={"immediate_danger": True})

    s = Session(model=HearsDanger())
    await s.say(user_text("unsafe"))
    assert params(s.calls("search")[0]["url"])["urgency"] == "U-0"
    # The check still asks its question, but U-0 already answers it: V2's hotline-only
    # card is shown, with V2's own words for it, and nothing blocks the results.
    assert await s.question() is None
    (card,) = s.tool_calls("show_emergency")
    assert card["args"]["stem"] == "If you are in danger, call now."
    assert [h["number"] for h in card["args"]["hotlines"]] == ["988", "911"]


async def test_the_emergency_check_sends_the_persons_own_words_once_per_message():
    s = Session()
    text = user_text("dialysis")
    await s.say(text)
    (check,) = s.calls("emergency_check")
    assert params(check["url"]) == {
        "query": text, "clarify": "never", "limit": "1",
        "tenant_id": s.v2.tenant_id, "locale": "en",
    }
    question = await s.question()
    assert (question["kind"], question["placement"]) == ("emergency", "before_results")
    await s.answer(picked=["U-1"])
    # Answering does not send the words again, and the search already had its urgency.
    assert len(s.calls("emergency_check")) == 1
    assert s.plan.danger is False and s.tool_calls("show_emergency") == []
    assert [c["args"]["need_code"] for c in s.tool_calls("show_resources")] == ["N-HOU-05"]
    assert s.model.reads == 1


async def test_a_skipped_emergency_question_is_not_asked_again_for_the_same_words():
    s = Session()
    await s.say(user_text("unsafe"))
    await s.answer(skipped=True)
    assert await s.question() is None
    assert s.plan.danger is False
    assert "urgency" not in params(s.calls("search")[-1]["url"])


async def test_when_the_model_is_not_confident_only_a_query_goes_and_v2_asks():
    s = Session()
    await s.say(user_text("vague"))
    first = params(s.calls("search")[0]["url"])
    assert "needs" not in first and "clarify" not in first
    question = await s.question()
    assert (question["kind"], question["id"], question["allow_other"]) == ("question", "no_match", True)
    assert [o["results_count"] for o in question["options"]] == [48, 31, 27]
    # A weak match is "ask", never "no help exists": nothing was presented as an answer.
    assert s.tool_calls("show_resources") == []

    await s.answer(picked=["N-FOD-01"])
    second = params(s.calls("search")[-1]["url"])
    assert second["needs"] == "N-FOD-01" and second["clarify"] == "never"
    need = s.plan.need("N-FOD-01")
    assert need.origin == "answer" and len(need.candidates) == 2
    # no_match options are guesses: the ones left unpicked are not passed.
    assert s.plan.passed_needs == []
    assert s.model.reads == 1


async def test_typed_text_goes_back_to_read_and_is_checked_again():
    s = Session()
    await s.say(user_text("vague"))
    await s.answer(other=user_text("unsafe"))
    assert s.model.reads == 2
    checks = [params(c["url"])["query"] for c in s.calls("emergency_check")]
    assert checks == [user_text("vague"), user_text("unsafe")]
    question = await s.question()
    assert question["kind"] == "emergency"


async def test_relay_mode_sends_no_model_needs():
    s = Session()
    await s.say(user_text("wic"), mode="relay")
    search = params(s.calls("search")[0]["url"])
    assert search["query"] == "WIC office" and "needs" not in search and "clarify" not in search
    # V2's own guess is shown with its echo, and is never sent back as a confirmed need.
    guess = s.plan.need("N-FOD-02")
    assert (guess.origin, guess.intent.source, guess.intent.state) == ("v2_inferred", "inferred", "use")
    assert s.plan.need("N-HLT-06") is None  # state "ask": V2 would ask, so it is not shown as used
    (cards,) = s.tool_calls("show_resources")
    assert cards["args"]["need_code"] == "N-X" and len(cards["args"]["resources"]) == 4
    # A with_results question comes after the cards.
    question = await s.question()
    assert (question["id"], question["placement"]) == ("narrow:N-FOD", "with_results")


async def test_add_dismiss_and_remove_cost_no_model_call_and_no_v2_call():
    s = Session()
    await s.say(user_text("veteran"))
    home, job = s.plan.needs
    shared, other = home.candidates[0].id, home.candidates[2].id
    v2_calls, reads, replies = len(s.calls()), s.model.reads, s.model.replies

    await s.act(type="add", resource_id=shared, need_code="N-HOU-02")
    assert [r.id for r in s.plan.need("N-HOU-02").resources] == [shared]
    assert s.plan.need("N-WRK-01").resources == []

    await s.act(type="add", resource_id=shared)  # no need named: under every need it covers
    assert [r.id for r in s.plan.need("N-WRK-01").resources] == [shared]

    await s.act(type="dismiss", resource_id=other)
    assert other in s.plan.dismissed
    assert other not in [c.id for n in s.plan.needs for c in n.candidates]

    await s.act(type="remove", resource_id=shared, need_code="N-WRK-01")
    assert s.plan.need("N-WRK-01").resources == []
    assert [r.id for r in s.plan.need("N-HOU-02").resources] == [shared]

    assert (len(s.calls()), s.model.reads, s.model.replies) == (v2_calls, reads, replies)
    assert s.result["actions"] == []


async def test_a_dismissed_resource_stays_hidden_from_later_results():
    s = Session()
    await s.say(user_text("veteran"))
    gone = s.plan.needs[0].candidates[0].id
    await s.act(type="dismiss", resource_id=gone)
    await s.say(user_text("veteran"))  # the same search again
    assert gone not in [c.id for n in s.plan.needs for c in n.candidates]


# ---- no case-note text reaches a search query ----


async def test_no_case_note_text_reaches_any_search_query():
    for name, scenario in SCENARIOS.items():
        s = Session()
        text = scenario["turns"][0]["user"]
        await s.say(text)
        for answer in scenario["answers"]:
            await s.answer(**answer)
        notes = [n.text.lower() for n in s.plan.case_notes]
        for call in s.calls("search"):
            query = params(call["url"]).get("query", "").lower()
            assert query != text.lower(), name
            assert len(query.split()) <= 8, (name, query)
            for note in notes:
                assert note not in query, (name, note, query)
        # The one call that carries the person's words is the emergency check.
        assert [params(c["url"])["query"] for c in s.calls("emergency_check")] == [text]


async def test_a_model_that_writes_a_case_note_into_the_query_is_overruled(v2_mock, fixtures):
    class Leaky(CountingModel):
        async def read(self, transcript, plan, config):
            self.reads += 1
            return CarePlanUpdate(
                needs=[NeedUpdate(code="N-FOD-02")],
                case_notes=["Lost her job at the cannery last month"],
                search_queries=[GroupQuery(urgency="U-X", query="lost her job at the cannery")],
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
    s = Session(model=Leaky())
    await s.say(user_text("wic"))
    (search,) = s.calls("search")
    assert params(search["url"])["query"] == "Food Stamps and WIC"
    assert "cannery" not in search["url"]


async def test_at_most_three_questions_per_person(v2_mock, fixtures):
    s = Session(question_limit=0)
    await s.say(user_text("vague"))
    assert await s.question() is None
