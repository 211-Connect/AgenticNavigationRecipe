"""What goes inside the AG-UI events. AG-UI fixes the envelope; these models fix the contents.

* `show_resources`, `show_emergency`, `ask_emergency` and `show_followups` are the UI tools:
  their arguments are card data.
* `SharedState` is the agent state the page reads (STATE_SNAPSHOT) and writes into: card
  `actions` and question `taps`, held on the page while a run is going and sent as the
  next run's input.

`packages/ui-types` is generated from `UiContract`; a test fails when it is stale.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field
from sune import CarePlan, Resource, V2Call

SHOW_RESOURCES = "show_resources"
SHOW_EMERGENCY = "show_emergency"
#: V2's safety check, drawn the moment triage returns (its args are a SafetyCheckArgs).
#: The interrupt that follows at the end of the run takes the answer.
ASK_EMERGENCY = "ask_emergency"
#: Follow-up questions the model wrote in OpenUI Lang, checked and rewritten by code.
SHOW_FOLLOWUPS = "show_followups"
#: "Where should I look?": drawn by code when the active need is met near the person and
#: the place is not known. Typed words are a new message; "search without a place" an action.
ASK_PLACE = "ask_place"
Placement = Literal["popup", "before_results", "with_results"]


class Hotline(BaseModel):
    label: str
    number: str


class ShowResourcesArgs(BaseModel):
    """One group of resource cards: the candidates for one need."""

    need_code: str
    need_label: str
    urgency: str
    urgency_label: str
    #: The search query written for this group, shown above the cards.
    query: str | None = None
    #: The exact V2 URL. It holds no key, so anyone can rerun it with their own.
    v2_url: str | None = None
    total: int | None = None
    weak_match: bool = False
    #: The same options as data, for a client that draws its own cards.
    resources: list[Resource] = Field(default_factory=list)
    #: The same options as OpenUI Lang (openui.com): a carousel the page renders with its
    #: component library. Written by code from V2's answer, never by the model.
    ui: str = ""


class ShowEmergencyArgs(BaseModel):
    """The hotlines, exactly as V2 sent them. `popup` blocks the chat until closed."""

    stem: str
    hotlines: list[Hotline] = Field(default_factory=list)
    placement: Placement = "popup"
    v2_url: str | None = None
    #: The id of an emergency question drawn earlier (`ask_emergency`) that this card
    #: closes: the hotlines already answer it, so nobody has to.
    replaces: str | None = None


class AskPlaceArgs(BaseModel):
    """The place question for one need. Written by code, never by the model."""

    need_code: str
    need_label: str
    #: `visit`: the person goes there. `comes_to_you`: the help comes to their home.
    kind: Literal["visit", "comes_to_you"] = "visit"
    stem: str
    note: str
    #: In danger: offered after the hotlines and the list, which never waited for it.
    optional: bool = False


class FollowUpChoice(BaseModel):
    label: str
    value: str


#: `clarify`: asked now, because the search needs the answer. `refine`: offered after a list,
#: in the "We may be able to find better help" card, to narrow the need or find others.
#: `explore`: once the plan covers every need, longer-term help to look at next.
FollowUpPurpose = Literal["clarify", "refine", "explore"]


class FollowUpQuestion(BaseModel):
    #: Unique in the conversation: `fq-1`, `fq-2`. A tap names it.
    id: str
    purpose: FollowUpPurpose = "clarify"
    stem: str
    choices: list[FollowUpChoice] = Field(default_factory=list)
    multi: bool = False


class ShowFollowupsArgs(BaseModel):
    """Follow-up questions. The model wrote them; code checked them against the library."""

    questions: list[FollowUpQuestion] = Field(default_factory=list)
    purpose: FollowUpPurpose = "clarify"
    #: `refine` only: the need whose list the questions are about.
    need_code: str | None = None
    #: The same questions as OpenUI Lang (FollowUps, Question, Choice, OwnWords), written by
    #: code from what it parsed. `questions[i]` is the i-th Question in it.
    ui: str = ""


class SafetyOption(BaseModel):
    label: str
    #: An urgency code (`U-0` is "Yes, I am in danger"). Code applies it; no model reads it.
    value: str
    description: str | None = None


class SafetyCheckArgs(BaseModel):
    """V2's safety check, the `ask_emergency` card: a safety valve, not how the agent asks.

    The agent's own questions are follow-ups (`show_followups`). This one comes from V2's
    emergency detection on the person's words (triage). Stem, options and hotlines are V2's own.
    """

    id: str
    placement: Placement
    stem: str
    options: list[SafetyOption] = Field(default_factory=list)
    hotlines: list[Hotline] = Field(default_factory=list)
    v2_url: str | None = None


class Tap(BaseModel):
    """An answer tapped on a question. Held on the page during a run, then sent as input.

    An emergency tap is applied by code (`U-0` sets danger); a follow-up tap is told to the
    agent. Neither is a new message, so triage does not run on it.
    """

    kind: Literal["emergency", "followup"]
    question_id: str
    #: The `value` of each tapped option or choice.
    picked: list[str] = Field(default_factory=list)
    skipped: bool = False


class Action(BaseModel):
    """A tap on a card.

    `add`, `dismiss`, `remove` and `pick_location` (one location of a service offered at
    several) are applied by code: no LLM call, no V2 call.
    `next_need` closes the active need and starts the next one; `skip_place` searches the
    active need without a place; `focus_need` makes a waiting need the active one, because
    the person picked it. All three start the agent, with no ack and no triage.
    `show_more` asks V2 for the next page of the active need's search and adds what is new
    to the end of its list, in code: no model call.
    """

    type: Literal["add", "dismiss", "remove", "next_need", "skip_place", "pick_location", "focus_need", "show_more"]
    resource_id: str = ""
    need_code: str | None = None


class SharedState(BaseModel):
    """The agent state the page shares. The page writes only `actions` and `taps`."""

    care_plan: CarePlan = Field(default_factory=CarePlan)
    actions: list[Action] = Field(default_factory=list)
    taps: list[Tap] = Field(default_factory=list)
    v2_calls: list[V2Call] = Field(default_factory=list)


class UiContract(BaseModel):
    """The root the TypeScript types are generated from."""

    state: SharedState
    show_resources: ShowResourcesArgs
    show_emergency: ShowEmergencyArgs
    ask_emergency: SafetyCheckArgs
    show_followups: ShowFollowupsArgs
    ask_place: AskPlaceArgs
    tap: Tap
    action: Action
