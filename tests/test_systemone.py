"""System One (systemone.py): quick judgments the graph acts on, and falls back from.

A fake decider stands in for the model here; the questions themselves were measured against
pplx-decider-flash on a labelled set (2026-11-28, about 130 cases).
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest
import respx
from care_plan_api.graph import build_graph
from care_plan_api.offline import replay
from care_plan_api.settings import Settings
from care_plan_api.systemone import (
    PROVIDER,
    Fit,
    OpenRouterDecider,
    Service,
    fit_requests,
    fits_of,
    list_fit,
    read_request,
    reading_of,
    thresholds_for,
)

from .support import CountingModel, Session, call, user_text

FLASH = "perplexity/pplx-decider-flash-v1.3:free"
MOVING = "I need help moving to my section 8 housing I just got"


class FakeDecider:
    """Answers each request with a handler(name, state, questions); None plays a failure."""

    def __init__(self, handler):
        self.model = FLASH
        self.handler = handler
        self.requests: list[tuple[str, dict[str, Any], dict[str, Any]]] = []

    async def decide(self, name, state, questions, config=None):
        self.requests.append((name, state, questions))
        return self.handler(name, state, questions)


def choice(value: str, confidence: float = 0.95) -> dict[str, Any]:
    return {"type": "choice", "choice": value, "confidence": confidence, "probabilities": {value: confidence}}


def level(n: int, score: float | None = None) -> dict[str, Any]:
    return {"type": "score", "score": n if score is None else score,
            "probabilities": {str(k): (0.9 if k == n else 0.05) for k in range(3)}}


def quiet_read(name, state, questions):
    """Reads nothing for sure, judges nothing: the agent model does all of it."""
    return {} if name == "read" else None


def with_decider(decider, model=None) -> Session:
    s = Session(model)
    s.graph = build_graph(s.model, s.v2, s.settings, decider=decider)
    s.graph_decider = decider
    return s


@pytest.fixture
def loose_v2(fixtures):
    with respx.mock(assert_all_called=False) as router:
        router.route(host="v2.test").mock(side_effect=replay(fixtures, strict=False))
        yield router


# ---- the questions ----

def test_what_a_service_offers_is_judged_without_the_person_and_who_it_serves_with_them():
    services = [Service("a", "Men's Shelter", "Beds for single men", "Men 18 and up")]
    (name, offers, q), (name2, serves, q2) = fit_requests("A place to sleep tonight.", "Woman, age 30", services)
    assert (name, name2) == ("fit", "serves")
    assert "person" not in offers and "who" not in offers["services"]["s0"]
    assert serves["person"] == "Woman, age 30" and serves["services"]["s0"]["who"] == "Men 18 and up"
    assert q["help_s0"]["type"] == "score" and q2["excl_s0"]["type"] == "noul"
    # Nothing known about the person: nothing to exclude them by, so no second request.
    assert len(fit_requests("Food.", "", services)) == 1


def test_fit_composes_in_code():
    services = [Service("a", "A", ""), Service("b", "B", ""), Service("c", "C", "")]
    fits = fits_of(services, {"help_s0": level(2), "help_s1": level(0), "help_s2": level(1)},
                   {"excl_s0": {"noul": 0.9}, "excl_s2": {"noul": 0.1}}, thresholds_for(FLASH))
    assert fits["a"] == Fit(level=2, score=2, excluded=True)
    assert (fits["b"].word, fits["c"].word) == ("none", "partial")
    # The only "good" one serves a group the person is not in: some, not good.
    assert list_fit(list(fits.values())) == "some"
    assert list_fit([fits["b"]]) == "none"


def test_a_reading_acts_only_on_sure_answers_and_never_guesses_identity():
    open_q = [{"id": "fq-1", "stem": "Do you have a Section 8 voucher?",
               "choices": [{"label": "Yes", "value": "yes"}, {"label": "No", "value": "no"}]}]
    state, questions = read_request("yeah I have section 8", "Where should I look?", open_q)
    assert state["open_questions"] == {"fq-1": "Do you have a Section 8 voucher?"}
    assert set(questions["answer:fq-1"]["criteria"]) == {"yes", "no", "none", "not_answered"}
    assert not [k for k in questions if "imm" in k.lower() or "identity" in k.lower()]
    limits = thresholds_for(FLASH)
    sure = reading_of({"answer:fq-1": choice("yes"), "says_more": {"noul": 0.1}, "urgency": choice("U-2"),
                       "vet": {"noul": 0.92}, "place": choice("decline", 0.8)}, open_q, limits)
    assert sure.answers == {"fq-1": ["yes"]} and not sure.says_more
    assert "urgency U-2" in sure.note and "E-VET Veteran" in sure.note
    # Declining a place is never asked again, so it needs more than an ordinary answer.
    assert sure.place_kind is None
    unsure = reading_of({"answer:fq-1": choice("yes", 0.5), "urgency": choice("not_stated")}, open_q, limits)
    assert unsure.answers == {} and unsure.note == ""


async def test_the_client_asks_only_endpoints_that_keep_nothing_and_a_failure_is_none():
    sent = []

    def answer(request):
        sent.append(request)
        return httpx.Response(200, json={"answers": {"x": {"type": "noul", "noul": 0.9}}})

    settings = Settings(_env_file=None, openrouter_api_key="k", openrouter_systemone_model=FLASH)
    decider = OpenRouterDecider(settings, http=httpx.AsyncClient(transport=httpx.MockTransport(answer)))
    got = await decider.decide("read", {"message": "hi"}, {"x": {"type": "noul", "instructions": "?"}},
                               {"configurable": {"thread_id": "t1"}})
    assert got == {"x": {"type": "noul", "noul": 0.9}}
    body = __import__("json").loads(sent[0].content)
    assert body["provider"] == PROVIDER and body["model"] == FLASH and body["session_id"] == "t1"
    assert str(sent[0].url) == "https://openrouter.ai/api/v1/systemone"
    down = OpenRouterDecider(settings, http=httpx.AsyncClient(transport=httpx.MockTransport(
        lambda r: httpx.Response(503))))
    assert await down.decide("read", {}, {}) is None


# ---- the graph ----

def judge(order: dict[int, tuple[int, float, bool]]):
    """help level, score and excluded for service s{i}; unlisted ones are good."""
    def handler(name, state, questions):
        if name == "read":
            return {}
        if name == "fit":
            return {k: level(*order.get(int(k[6:]), (2, 1.5))[:2]) for k in questions}
        return {k: {"type": "noul", "noul": 0.9 if order.get(int(k[6:]), (2, 1.5, False))[2] else 0.05}
                for k in questions}
    return handler


@pytest.mark.usefixtures("v2_mock")
async def test_code_lists_the_services_that_help_best_first_and_leaves_out_the_rest():
    s = with_decider(FakeDecider(judge({0: (2, 1.9, True), 1: (0, 0.1, False), 2: (1, 0.9, False), 3: (2, 1.99, False)})))
    await s.say(user_text("veteran"))
    need = s.plan.needs[0]
    ids = [c.id for c in need.candidates]
    # Excluded (a group the person is not in) and no help: off the list. The best first.
    assert ids[0] not in need.shown and ids[1] not in need.shown
    assert need.shown[0] == ids[3] and ids[2] in need.shown
    # The model read the verdict with the results, and left service_ids out.
    results = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "Code checked each service against Keeping My Home" in results and '"fit": "good"' in results
    assert '"excluded": true' in results


@pytest.mark.usefixtures("loose_v2")
async def test_when_none_help_code_widens_before_the_model_reads_them():
    widened = []

    def handler(name, state, questions):
        if name == "read":
            return {}
        if name == "serves":
            return {k: {"type": "noul", "noul": 0.05} for k in questions}
        widened.append(len(questions))
        none = len(widened) == 1  # the first list: none help; what widening found: good
        return {k: level(0 if none else 2) for k in questions}

    s = with_decider(FakeDecider(handler))
    await s.say(user_text("veteran"))
    st = await s.state()
    assert "N-HOU-02" in st["widened_codes"] and st["widened_steps"]["N-HOU-02"]
    # Still two model steps: search, then present. No present_plan(fit=none) round trip.
    assert s.model.steps == 2
    results = " ".join(str(m.content) for m in s.model.seen[-1].messages)
    assert "None helped at first, so code widened the search" in results


@pytest.mark.usefixtures("v2_mock")
async def test_with_the_decider_failing_the_turn_plays_as_it_always_did():
    plain, failing = Session(), with_decider(FakeDecider(lambda *a: None))
    await plain.say(user_text("veteran"))
    await failing.say(user_text("veteran"))
    assert failing.plan.needs[0].shown == plain.plan.needs[0].shown
    assert failing.model.steps == plain.model.steps and (await failing.state())["judged"] == {}


@pytest.mark.usefixtures("loose_v2")
async def test_an_open_question_answered_in_words_is_closed_like_a_tap():
    ask = ('root = FollowUps([q1], w)\nq1 = Question("Do you have a Section 8 voucher?", [c1, c2], false)\n'
           'c1 = Choice("Yes", "yes")\nc2 = Choice("No", "no")\nw = OwnWords()')
    model = CountingModel({"t": {"turns": [{"user": "help with housing", "steps": [
        [call("ask_followups", program=ask)],
        [call("present_plan", message="Tell me a little more.")],
    ]}]}})

    def handler(name, state, questions):
        if name == "read" and "answer:fq-1" in questions:
            return {"answer:fq-1": choice("yes"), "says_more": {"noul": 0.1}}
        return {} if name == "read" else None

    s = with_decider(FakeDecider(handler), model)
    await s.say("help with housing")
    await s.say("yeah I have section 8")
    assert s.plan.answered == ["fq-1"]
    st = await s.state()
    assert st["closed"] == ["fq-1"]
    assert st["answers"] == ["Do you have a Section 8 voucher? -> Yes (said in their own words)"]
    # Answered once, it is not read again.
    await s.say("thanks")
    last_read = [q for name, _, q in s.graph_decider.requests if name == "read"][-1]
    assert "answer:fq-1" not in last_read


@pytest.mark.usefixtures("loose_v2")
async def test_a_long_place_answer_is_set_in_code_when_system_one_reads_it_as_a_zip_code():
    def handler(name, state, questions):
        if name == "read" and "place" in questions:
            return {"place": choice("zip_only")}
        return {} if name == "read" else None

    s = with_decider(FakeDecider(handler))
    await s.say(MOVING)
    await s.say("the zip code here is 98101 i think")
    assert s.plan.place is not None and s.plan.place.region == ["zip:98101"]
    # A place answer is not sent to V2's emergency check.
    assert [c for c in s.calls("emergency_check") if "98101" in c["url"]] == []


@pytest.mark.usefixtures("loose_v2")
async def test_declining_the_place_in_words_searches_without_one_at_once():
    def handler(name, state, questions):
        if name == "read" and "place" in questions:
            return {"place": choice("decline", 0.95)}
        return {} if name == "read" else None

    s = with_decider(FakeDecider(handler))
    await s.say(MOVING)
    steps = s.model.steps
    await s.say("I'd rather not say")
    assert s.plan.place_declined
    search = next(c["url"] for c in s.calls("search") if "moving+help" in c["url"])
    assert "region=" not in search
    # The held search ran before the model's first step of this turn.
    first = s.model.seen[steps]
    assert any(c["id"].startswith("held-") for m in first.messages for c in getattr(m, "tool_calls", None) or [])


@pytest.mark.usefixtures("v2_mock")
async def test_a_first_message_is_read_beside_the_ack_and_its_reading_reaches_the_notes():
    def handler(name, state, questions):
        if name == "read":
            return {"urgency": choice("U-3"), "vet": {"type": "noul", "noul": 0.97}}
        return None

    decider = FakeDecider(handler)
    s = with_decider(decider)
    await s.say(user_text("veteran"))
    assert [name for name, _, _ in decider.requests].count("read") == 1
    notes = " ".join(str(m.content) for m in s.model.seen[0].messages)
    assert "A fast classifier read this message as: urgency U-3; E-VET Veteran" in notes
    assert (await s.state())["read_pending"] is False



@pytest.mark.usefixtures("loose_v2")
async def test_a_question_offering_more_needs_can_be_turned_down_by_tap_or_in_words():
    """LangSmith 7db30e20 (2026-11-28): "Do you also need help with any of these?" had no way
    to say neither, and "neither" was read as no answer, so the card stayed for good."""
    ask = ('root = FollowUps([q1], w)\nq1 = Question("Do you also need help with any of these?", [c1, c2], true)\n'
           'c1 = Choice("Money for basic needs", "N-MON-01")\nc2 = Choice("Finding a place to live", "N-HOU-04")\n'
           'w = OwnWords()')
    model = CountingModel({"t": {"turns": [{"user": "help with housing", "steps": [
        [call("ask_followups", program=ask)],
        [call("present_plan", message="Tell me a little more.")],
    ]}]}})
    seen = []

    def handler(name, state, questions):
        if name == "read" and "answer:fq-1" in questions:
            seen.append(questions["answer:fq-1"]["criteria"])
            return {"answer:fq-1": choice("none"), "says_more": {"noul": 0.2}}
        return {} if name == "read" else None

    s = with_decider(FakeDecider(handler), model)
    await s.say("help with housing")
    drawn = (await s.state())["followups"]["fq-1"]
    assert [c["value"] for c in drawn["choices"]] == ["N-MON-01", "N-HOU-04", "none"]
    assert drawn["choices"][-1]["label"] == "None of these"
    await s.say("neither just help me move")
    assert "none" in seen[0]
    assert s.plan.answered == ["fq-1"]
    assert (await s.state())["answers"][-1] == "Do you also need help with any of these? -> None of these (said in their own words)"
    # No need was added for it.
    assert not {"N-MON-01", "N-HOU-04"} & {n.code for n in s.plan.needs}
