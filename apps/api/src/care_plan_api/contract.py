"""What goes inside the AG-UI events. AG-UI fixes the envelope; these models fix the contents.

* `show_resources`, `show_emergency` and `ask_emergency` are the UI tools: their arguments
  are card data.
* `SharedState` is the agent state the page reads (STATE_SNAPSHOT) and writes actions into.
* `QuestionPayload` is the value of an interrupt; `QuestionAnswer` resumes it.

`packages/ui-types` is generated from `UiContract`; a test fails when it is stale.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from sune import CarePlan, Resource, V2Call

SHOW_RESOURCES = "show_resources"
SHOW_EMERGENCY = "show_emergency"
#: V2's emergency question, drawn the moment triage returns (its args are a QuestionPayload).
#: The interrupt that follows at the end of the run takes the answer.
ASK_EMERGENCY = "ask_emergency"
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


class QuestionOption(BaseModel):
    label: str
    value: str
    parameter: Literal["needs", "passed_needs", "urgency"]
    description: str | None = None
    results_count: int | None = None


class QuestionPayload(BaseModel):
    """A question from V2, relayed. The stem, options and hotlines are V2's own."""

    kind: Literal["emergency", "question"]
    id: str
    type: Literal["emergency", "urgency", "need"]
    placement: Placement
    stem: str
    options: list[QuestionOption] = Field(default_factory=list)
    multi_select: bool = False
    allow_other: bool = False
    none_of_these: bool = False
    hotlines: list[Hotline] = Field(default_factory=list)
    v2_url: str | None = None


class QuestionAnswer(BaseModel):
    """The resume value of an interrupt. A tap is applied as it is, with no LLM call."""

    #: The `value` of each tapped option.
    picked: list[str] = Field(default_factory=list)
    #: Typed text. It is a new message, so triage runs on it.
    other: str | None = None
    #: Skip, or "None of these".
    skipped: bool = False


class Action(BaseModel):
    """A tap on a card. Applied by a reducer node: no LLM call, no V2 call."""

    type: Literal["add", "dismiss", "remove"]
    resource_id: str
    need_code: str | None = None


class SharedState(BaseModel):
    """The agent state the page shares. The page writes only `actions`."""

    care_plan: CarePlan = Field(default_factory=CarePlan)
    actions: list[Action] = Field(default_factory=list)
    v2_calls: list[V2Call] = Field(default_factory=list)


class UiContract(BaseModel):
    """The root the TypeScript types are generated from."""

    state: SharedState
    show_resources: ShowResourcesArgs
    show_emergency: ShowEmergencyArgs
    question: QuestionPayload
    answer: QuestionAnswer
    action: Action
