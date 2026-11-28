"""An answer to the place question, handled in code (LangSmith, 2026-11-28, "moving help").

The person typed "98119" under "Where do you live?". The model spent a step on find_place and
two more choosing searches; triage sent "98119" to V2's emergency check, and V2 answered with
"Are you in danger right now?". Now a ZIP code or the exact name of one town is set in code,
the search the model already asked for runs at once, and a place alone is not triaged.
"""

from __future__ import annotations

from urllib.parse import parse_qsl, urlsplit

import pytest
import respx
from care_plan_api.cli import TapNotShown, _tap
from care_plan_api.offline import replay

from .support import NO_PLACE, CountingModel, Session, call

MOVING = "I need help moving to my section 8 housing I just got"


def params(url: str) -> dict[str, str]:
    return dict(parse_qsl(urlsplit(url).query))


def checks(s: Session) -> list[str]:
    return [params(c["url"])["query"] for c in s.calls("emergency_check")]


@pytest.fixture
def loose_v2(fixtures):
    """Recorded answers where there are some, an empty one where there are none."""
    with respx.mock(assert_all_called=False) as router:
        router.route(host="v2.test").mock(side_effect=replay(fixtures, strict=False))
        yield router


@pytest.mark.usefixtures("v2_mock")
async def test_a_zip_code_answer_is_set_in_code_and_the_held_search_runs_with_no_model_step():
    s = Session()
    await s.say(MOVING)
    assert s.plan.place is None and s.calls("search") == []
    steps = s.model.steps
    await s.say("98101")
    assert s.plan.place is not None and s.plan.place.region == ["zip:98101"]
    first = params(s.calls("search")[0]["url"])
    assert (first["query"], first["needs"], first["region"]) == ("moving help", "N-TRN-04", "zip:98101")
    # One model step: present_plan. No find_place, no step to choose the search again.
    assert s.model.steps - steps == 1
    assert "find_place" not in [c["name"] for m in s.model.seen[-1].messages for c in getattr(m, "tool_calls", [])]
    # The place alone is not sent to V2's emergency check: the first message was.
    assert checks(s) == [MOVING]
    assert (await s.state())["held_search"] is None


@pytest.mark.usefixtures("loose_v2")
async def test_a_sentence_under_the_place_question_is_left_to_the_model_and_triaged():
    s = Session()
    await s.say(MOVING)
    words = "I am at 98101 but I do not feel safe"
    await s.say(words)
    # Code does not read a sentence for a place, and V2 checks it for danger.
    assert s.plan.place is None
    assert checks(s) == [MOVING, words]
    assert (await s.state())["held_search"]["need"] == "N-TRN-04"


@pytest.mark.usefixtures("loose_v2")
async def test_once_a_needs_refining_questions_were_offered_the_model_is_told_to_leave_them_out():
    refine = ('root = FollowUps([q1], w)\nq1 = Question("Who is it for?", [c1, c2], false)\n'
              'c1 = Choice("Me", "me")\nc2 = Choice("My child", "child")\nw = OwnWords()')
    model = CountingModel({"t": {"turns": [{"user": "Where is the WIC office?", "steps": [
        [call("update_case", needs=[{"code": "N-FOD-02", "urgency": "U-X"}]),
         call("search_v2", needs=["N-FOD-02"], urgency="U-X", query="WIC office")],
        [call("present_plan", message="Here are WIC offices.", refine=refine)],
    ]}]}})
    s = Session(model)
    await s.say("Where is the WIC office?", care_plan=NO_PLACE)
    notes = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "were offered already" not in notes
    await s.say("what else is there")
    notes = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "were offered already: leave refine out of present_plan" in notes


@pytest.mark.usefixtures("v2_mock")
async def test_a_scripted_tap_that_is_not_on_screen_stops_instead_of_sending_an_empty_run():
    s = Session()
    await s.say(MOVING)
    steps, before = s.model.steps, await s.state()
    with pytest.raises(TapNotShown, match="not on screen: nope"):
        await _tap(s.graph, s.config, ["nope"])
    assert s.model.steps == steps
    assert (await s.state())["messages"] == before["messages"]
