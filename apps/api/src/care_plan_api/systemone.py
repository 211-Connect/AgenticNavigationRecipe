"""System One: quick judgments from a decision model, for code to act on.

A System One model reads a small state and answers typed questions in one pass: pick one
(Choice), a yes or no probability (Noul), or a place on a scale (Score). No text comes back, so
nothing is parsed, and a request takes about 150 ms (pplx-decider-flash, 2026-11-28). Code asks
it what a person could answer in a second and acts on the answers. Everything that needs writing
or reasoning stays with the agent model, and so does the last word: when this model is off, slow
or unsure, the graph does what it did before.

Two requests, both built here:

- fit: after a search, how well each service meets the active need (a Score). A second request,
  sent at the same time, asks whether each serves only a group the person is not in (a Noul).
  Two requests and not one: with the person's details in the same state, the model folded
  eligibility into fit (a men's shelter "does not help" a woman). Measured on 148 labelled
  judgments: 75% of levels right in one request, 96% in two.
- read: each new message. The kind of place answer, the choice an open question was answered
  with in words, and the case details: urgency, who it is for, characteristics and barriers.

Questions follow the systemone-build rules: one property each, the state path named, levels as
situations. Re-tune THRESHOLDS on a labelled set when the model changes.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx
from langchain_core.runnables import RunnableConfig, RunnableLambda

from .settings import Settings

log = logging.getLogger(__name__)

B = chr(96)  # a backtick: questions name the part of the state they judge

#: Only endpoints that keep nothing: OpenRouter refuses the call (404) rather than route it to
#: one that retains or trains on it. The conversation is in the state.
PROVIDER = {"zdr": True, "data_collection": "deny"}


@dataclass(frozen=True)
class Thresholds:
    """When code acts on an answer. Per model: each calibrates differently."""

    #: A Choice code acts on (a place answer, an open question answered in words).
    act: float = 0.75
    #: "I'd rather not say": the place is then never asked again, so higher.
    decline: float = 0.85
    #: A Noul or Choice passed to the agent as a reading of the case.
    note: float = 0.7
    #: A service that serves only a group the person is not in.
    excluded: float = 0.6
    #: The reply says more than its answer.
    says_more: float = 0.5


#: Tuned on a labelled set of about 130 cases (2026-11-28). A model not listed gets the default.
THRESHOLDS: dict[str, Thresholds] = {
    "perplexity/pplx-decider-flash-v1.3": Thresholds(),
}
DEFAULT_THRESHOLDS = Thresholds()


def thresholds_for(model: str) -> Thresholds:
    return THRESHOLDS.get(model.split(":")[0], DEFAULT_THRESHOLDS)


class Decider(Protocol):
    model: str

    async def decide(self, name: str, state: dict[str, Any], questions: dict[str, Any],
                     config: RunnableConfig | None = None) -> dict[str, Any] | None:
        """The answers, by question id, or None when the call failed or was too slow."""
        ...


class OpenRouterDecider:
    """OpenRouter's /systemone route. One shared HTTP client; tests pass their own."""

    def __init__(self, settings: Settings, http: httpx.AsyncClient | None = None):
        self.model = settings.openrouter_systemone_model
        self._url = settings.openrouter_base_url.rstrip("/") + "/systemone"
        self._key = settings.openrouter_api_key
        self._timeout = settings.systemone_timeout_s
        self._http = http

    async def decide(self, name: str, state: dict[str, Any], questions: dict[str, Any],
                     config: RunnableConfig | None = None) -> dict[str, Any] | None:
        config = config or {}
        body: dict[str, Any] = {"model": self.model, "state": state, "questions": questions, "provider": PROVIDER}
        thread = (config.get("configurable") or {}).get("thread_id")
        if thread:
            body["session_id"] = str(thread)[:256]

        async def send(payload: dict[str, Any]) -> dict[str, Any]:
            if self._http is None:
                self._http = httpx.AsyncClient()
            reply = await self._http.post(self._url, json=payload, timeout=self._timeout,
                                          headers={"Authorization": f"Bearer {self._key}"})
            reply.raise_for_status()
            return reply.json().get("answers") or {}

        # A runnable, so a trace shows each request with its questions and answers. Kept out of
        # the AG-UI stream like the agent's own calls.
        quiet = {**config, "metadata": {**(config.get("metadata") or {}), "emit-messages": False,
                                        "emit-tool-calls": False}}
        try:
            return await RunnableLambda(send, name=f"system_one:{name}").ainvoke(body, config=quiet)
        except Exception as error:  # noqa: BLE001 - a judgment lost costs nothing: the agent decides
            log.warning("System One %s failed (%s): the agent model decides", name, type(error).__name__)
            return None


def build_decider(settings: Settings) -> Decider | None:
    """Off offline (the scripted model plays whole scenarios) and when no model is set."""
    if settings.demo_offline or not settings.openrouter_systemone_model or not settings.openrouter_api_key:
        return None
    return OpenRouterDecider(settings)


# ---- fit: how well each service meets the active need ----

#: Low to high. Each level stands alone: the model never sees its number or its neighbours.
HELP_LEVELS = [
    f"The service offers a different kind of help, which would not help with the need in {B}need{B}",
    f"The service could help with part of the need in {B}need{B}, or connect the person to someone who helps with it",
    f"The service offers the help the person needs in {B}need{B}",
]
EXCLUDED_FOCUS = (
    "Groups by age, sex, family, pregnancy, military service, housing situation, or a crisis such "
    f"as domestic violence. A place it serves does not count. A group the person might belong to, "
    f"when {B}person{B} does not say, does not count."
)
#: Services judged in one request. Their states stay well inside the model's budget.
FIT_LIMIT = 15
#: The words of a service the model reads.
ABOUT_CHARS = 400


@dataclass(frozen=True)
class Service:
    id: str
    name: str
    does: str
    who: str = ""


@dataclass(frozen=True)
class Fit:
    #: 0: does not help; 1: could help with part, or refer on; 2: does what is needed.
    level: int
    #: The probability-weighted level, 0 to 2: the rank.
    score: float
    excluded: bool = False

    @property
    def word(self) -> str:
        return ("none", "partial", "good")[self.level]


def level_of(answer: dict[str, Any]) -> tuple[int, float]:
    """The most likely level, and the weighted one."""
    probabilities = answer.get("probabilities") or {}
    score = float(answer.get("score") or 0)
    try:
        level = int(max(probabilities, key=probabilities.get)) if probabilities else round(score)
    except ValueError:
        level = round(score)
    return max(0, min(2, level)), score


def fit_requests(need: str, person: str, services: list[Service]) -> list[tuple[str, dict[str, Any], dict[str, Any]]]:
    """(name, state, questions) for each request: what each service offers, without the person;
    who it serves, with them. No person, no second request: nothing to exclude them by."""
    services = services[:FIT_LIMIT]
    offers = {
        "need": need,
        "services": {f"s{i}": {"name": s.name, "does": s.does[:ABOUT_CHARS]} for i, s in enumerate(services)},
    }
    out = [("fit", offers, {
        f"help_s{i}": {"type": "score", "criteria": HELP_LEVELS,
                       "instructions": f"How well does the kind of help that {B}services.s{i}{B} offers meet the need in {B}need{B}?"}
        for i in range(len(services))})]
    if person:
        serves = {
            "person": person,
            "services": {f"s{i}": {"name": s.name, "who": s.who, "does": s.does[:ABOUT_CHARS]} for i, s in enumerate(services)},
        }
        out.append(("serves", serves, {
            f"excl_s{i}": {"type": "noul", "instructions": {
                "question": f"Does the service in {B}services.s{i}{B} say it serves only a group of people that the person in {B}person{B} is not part of?",
                "focus": EXCLUDED_FOCUS}}
            for i in range(len(services))}))
    return out


def fits_of(services: list[Service], help_answers: dict[str, Any] | None,
            excl_answers: dict[str, Any] | None, limits: Thresholds) -> dict[str, Fit]:
    out: dict[str, Fit] = {}
    for i, s in enumerate(services[:FIT_LIMIT]):
        answer = (help_answers or {}).get(f"help_s{i}")
        if not answer:
            continue
        level, score = level_of(answer)
        excl = (excl_answers or {}).get(f"excl_s{i}") or {}
        out[s.id] = Fit(level=level, score=score, excluded=float(excl.get("noul") or 0) >= limits.excluded)
    return out


def list_fit(fits: list[Fit]) -> str:
    """good: one or more do what is needed; some: one could help with part; none."""
    kept = [f for f in fits if not f.excluded]
    if any(f.level == 2 for f in kept):
        return "good"
    return "some" if any(f.level == 1 for f in kept) else "none"


# ---- read: one new message ----

PLACE_KINDS = {
    "zip_only": {"what": "Only a ZIP code, and nothing else about their situation", "examples": ["98119", "my zip is 98052"]},
    "place_only": {"what": "Only the name of a city, town, county, neighborhood or landmark, and nothing else about their situation",
                   "examples": ["Seattle", "King County"]},
    "address": {"what": "A street address with a house or building number", "examples": ["123 Main St, Renton"]},
    "place_and_more": {"what": "Names a place and also says something else about their situation or needs",
                       "examples": ["Tacoma, and I also need food"]},
    "decline": {"what": "Says they do not want to share where they are, or to skip it", "examples": ["I'd rather not say", "skip"]},
    "no_place": {"what": "Does not name any place", "examples": ["I need help with rent"]},
}
URGENCY = {
    "U-1": {"what": "Must be met within hours or days, with no dated deadline", "examples": ["I have nowhere to sleep tonight", "no food in the house"]},
    "U-2": {"what": "A dated event is coming that the need must be met before: a hearing, a shutoff date, a move-out day",
            "examples": ["my eviction hearing is in three weeks", "out by friday"]},
    "U-3": {"what": "A long-running problem with no date", "examples": ["I've been out of work for a year", "rent is too expensive"]},
    "U-4": {"what": "Planning ahead for something not happening yet", "examples": ["we are moving here next year"]},
    "not_stated": {"what": "The message gives no sign of when the help is needed"},
}
RELATIONSHIP = {
    "S-REL-SELF": 'The writer needs the help, or their own household does ("we cannot pay rent")',
    "S-REL-PARENT": "The writer is the parent or guardian of the person who needs help",
    "S-REL-CHILD": "The writer is the adult son or daughter of the person who needs help",
    "S-REL-PARTNER": "The writer is the spouse or partner of the person who needs help",
    "S-REL-FAMILY": "The writer is another relative: a brother, sister, grandparent, cousin",
    "S-REL-FRIEND": "The writer is a friend or neighbor",
    "S-REL-PRO": "The writer is a case manager, nurse, teacher or other professional helping a client",
    "unclear": "The message does not say who needs the help",
}
DIRECTION = {
    "S-DIR-SEEK": "The writer wants help with a problem",
    "S-DIR-GIVE": "The writer wants to give: donate, volunteer, foster",
    "S-DIR-ABOUT": "The writer asks about this service itself: hours, cost, how it works",
}
#: Yes or no about the person, each to a SUNE code. Never immigration status or identity
#: (E-IMM, E-ID): those are recorded only when the person states them, by the agent.
TRAITS: dict[str, tuple[str, str | None, str]] = {
    "vet": ("E-VET", "Veteran", "served in the military"),
    "kids": ("E-HH", "Has minor children", "has children under 18 at home"),
    "older": ("E-AGE", "Older adult (60+)", "is an older adult, age 60 or more"),
    "disability": ("E-DIS", None, "has a disability, a long-term illness, or a mental health condition"),
    "pregnant": ("E-PREG", "Pregnant", "is pregnant"),
    "uninsured": ("E-INS", "Uninsured", "has no health insurance"),
    "unsheltered": ("E-HOUS", "Unsheltered", "has no home to stay in: outside, in a car, or in a shelter"),
    "alone": ("E-HH", "Lives alone", "lives alone"),
}
BARRIERS: dict[str, tuple[str, str]] = {
    "cost": ("E-BAR-COST", "cannot afford something they need"),
    "access": ("E-BAR-ACCESS", "cannot get to a service, or a service's hours or building do not work for them"),
}
SAYS_MORE_FOCUS = ("A new need, a new problem, a feeling, or a new fact about the situation counts. "
                   "A reason or detail that is part of the answer does not.")
#: Open questions read per message: the newest.
OPEN_LIMIT = 3
#: The answer that turns every choice down. Code adds it as a Choice too (graph._followups).
NONE_OF_THESE = "none"
NONE_CRITERION = {"what": "The message turns down every choice", "examples": ["neither", "none of those", "no, just the move"]}


@dataclass
class Reading:
    """What code takes from one message."""

    place_kind: str | None = None
    #: Open questions answered in the person's words: question id -> the choice values
    #: (["none"] when they turned every choice down).
    answers: dict[str, list[str]] = field(default_factory=dict)
    #: The message says more than its answers: the agent reads it as usual.
    says_more: bool = True
    #: The case details, as a line for the agent's notes ("" when none is sure).
    note: str = ""


def read_request(message: str, place_question: str | None,
                 open_questions: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    """open_questions: follow-ups on screen with no answer yet (FollowUpQuestion dicts)."""
    state: dict[str, Any] = {"message": message}
    questions: dict[str, Any] = {
        "urgency": {"type": "choice", "criteria": URGENCY,
                    "instructions": f"When does the person in {B}message{B} need the help?"},
        "relationship": {"type": "choice", "criteria": RELATIONSHIP,
                         "instructions": f"Who is the writer of {B}message{B} to the person who needs help?"},
        "direction": {"type": "choice", "criteria": DIRECTION,
                      "instructions": f"What does the writer of {B}message{B} want?"},
    }
    for key, (_, _, says) in TRAITS.items():
        questions[key] = {"type": "noul", "instructions": f"Does {B}message{B} say the person who needs help {says}?"}
    for key, (_, says) in BARRIERS.items():
        questions[key] = {"type": "noul", "instructions": f"Does {B}message{B} say the person {says}?"}
    if place_question:
        state["asked"] = place_question
        questions["place"] = {"type": "choice", "criteria": PLACE_KINDS,
                              "instructions": f"What does the person give in {B}message{B}, in reply to {B}asked{B}?"}
    asked = [q for q in open_questions if q.get("choices")][-OPEN_LIMIT:]
    if asked:
        state["open_questions"] = {q["id"]: q["stem"] for q in asked}
        for q in asked:
            criteria = {c["value"]: f'The message picks, or says yes to: {c["label"]}' for c in q["choices"]}
            # Turning every choice down is an answer too. Without it, "neither" is no answer and
            # the question stays open for good (LangSmith, 2026-11-28: three messages saying
            # neither, read as not answered). Described the same whether or not code drew a
            # "None of these" choice: its label alone was read far less surely (0.51 vs 0.98).
            criteria[NONE_OF_THESE] = NONE_CRITERION
            criteria["not_answered"] = "The message does not answer it: it is about something else"
            questions[f"answer:{q['id']}"] = {
                "type": "choice", "criteria": criteria,
                "instructions": f"Which answer to {B}open_questions.{q['id']}{B} does {B}message{B} give?"}
        questions["says_more"] = {"type": "noul", "instructions": {
            "question": f"Does {B}message{B} say something more than answers to {B}open_questions{B}?",
            "focus": SAYS_MORE_FOCUS}}
    return state, questions


def _confident(answer: dict[str, Any] | None, floor: float) -> str | None:
    if not answer or answer.get("choice") is None:
        return None
    confidence = answer.get("confidence")
    if confidence is None:
        confidence = max((answer.get("probabilities") or {}).values(), default=0)
    return answer["choice"] if confidence >= floor else None


def reading_of(answers: dict[str, Any], open_questions: list[dict[str, Any]], limits: Thresholds) -> Reading:
    reading = Reading()
    place = answers.get("place")
    reading.place_kind = _confident(place, limits.decline if (place or {}).get("choice") == "decline" else limits.act)
    for q in open_questions:
        value = _confident(answers.get(f"answer:{q['id']}"), limits.act)
        if value and value != "not_answered" and value in {c["value"] for c in q.get("choices") or []} | {NONE_OF_THESE}:
            reading.answers[q["id"]] = [value]
    reading.says_more = float((answers.get("says_more") or {}).get("noul", 1)) >= limits.says_more
    heard: list[str] = []
    urgency = _confident(answers.get("urgency"), limits.note)
    if urgency and urgency != "not_stated":
        heard.append(f"urgency {urgency}")
    who = _confident(answers.get("relationship"), limits.note)
    if who and who != "unclear":
        heard.append(who)
    direction = _confident(answers.get("direction"), limits.note)
    if direction and direction != "S-DIR-SEEK":
        heard.append(direction)
    for key, (code, value, _) in TRAITS.items():
        if float((answers.get(key) or {}).get("noul", 0)) >= limits.note:
            heard.append(f"{code}{f' {value}' if value else ''}")
    for key, (code, _) in BARRIERS.items():
        if float((answers.get(key) or {}).get("noul", 0)) >= limits.note:
            heard.append(code)
    if heard:
        reading.note = ("A fast classifier read this message as: " + "; ".join(heard)
                        + ". A hint, not the case: record in update_case only what the person said.")
    return reading
