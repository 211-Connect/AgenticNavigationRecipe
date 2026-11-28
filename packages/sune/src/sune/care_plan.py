"""The care plan: what the agent holds between V2 calls.

V2 keeps no memory between calls and takes one urgency per call, so the agent holds the plan.
Needs and urgency are the two SUNE dimensions V2 reads today. Stance, characteristics and
barriers are recorded and shown, but not sent (a SUNE working draft).
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from .vocabulary import Urgency


class CodeNote(BaseModel):
    """One recorded SUNE code, with the turn it came from."""

    code: str
    label: str
    value: str | None = None
    detail: str | None = None
    #: Immigration status and identity: recorded only when stated, never asked or inferred.
    sensitive: bool = False
    turn: int = 0


class CaseNote(BaseModel):
    """Only what no SUNE code holds. Never sent to V2."""

    text: str
    turn: int = 0


class Place(BaseModel):
    """A point or a region id, never a guessed radius."""

    label: str | None = None
    #: (longitude, latitude)
    coords: tuple[float, float] | None = None
    #: Region ids such as `zip:98101` or `county:53033`.
    region: list[str] = Field(default_factory=list)
    #: The Region's outline as GeoJSON (Polygon or MultiPolygon), from the Regions API. For
    #: the map only: search sends the id and V2 looks up the shape itself.
    geometry: dict[str, Any] | None = None
    #: Shown under the map when the Regions API sends one (its licence asks for it).
    attribution: str | None = None


class IntentEcho(BaseModel):
    """V2's echo for one value: who set it, and whether V2 uses it or would ask."""

    source: str
    state: str
    confidence: float | None = None


class PhoneLine(BaseModel):
    number: str
    #: `voice`, `fax`, `text`, `tty`, as the record says.
    type: str | None = None
    description: str | None = None


class ContactLine(BaseModel):
    name: str | None = None
    title: str | None = None
    email: str | None = None
    phones: list[PhoneLine] = Field(default_factory=list)


class ResourceDetails(BaseModel):
    """The full record behind a hit, as Norse's resource page shows it.

    Fetched from `POST /resource/batch` (Norse-API), only for the services the agent put
    on the person's list, so the search itself stays one call. Every value is the record's
    own text; nothing here is written by the model.
    """

    service_name: str | None = None
    #: A notice the provider posted ("We are closed this week").
    alert: str | None = None
    description: str | None = None
    eligibility: str | None = None
    application_process: str | None = None
    required_documents: list[str] = Field(default_factory=list)
    fees: str | None = None
    hours: str | None = None
    languages: list[str] = Field(default_factory=list)
    interpretation_services: str | None = None
    accessibility: str | None = None
    transportation: str | None = None
    service_area: str | None = None
    phones: list[PhoneLine] = Field(default_factory=list)
    contacts: list[ContactLine] = Field(default_factory=list)
    email: str | None = None
    website: str | None = None
    address: str | None = None
    location_name: str | None = None
    organization_name: str | None = None
    organization_description: str | None = None
    organization_url: str | None = None
    #: Taxonomy names ("Food Pantries").
    categories: list[str] = Field(default_factory=list)
    #: When the 211 last confirmed the record, as the API sent it (an ISO date).
    last_assured: str | None = None
    attribution: str | None = None
    #: The record on the 211's own resource page, when RESOURCE_PAGE_URL is set.
    page_url: str | None = None


class Resource(BaseModel):
    """One service at one location, as a card shows it. Built from a V2 hit's `_source`."""

    id: str
    #: The id the resource endpoints know it by (a hit's `_id` is the service id).
    service_at_location_id: str | None = None
    name: str
    organization: str | None = None
    description: str | None = None
    phone: str | None = None
    website: str | None = None
    email: str | None = None
    address: str | None = None
    #: (longitude, latitude)
    coords: tuple[float, float] | None = None
    #: V2's location type is `virtual`: online, by phone, or at a location kept private.
    #: There is no address to visit and no pin for the map.
    virtual: bool = False
    #: What the record says about a virtual location ("Location is confidential").
    location_note: str | None = None
    #: The location's own name ("Public Health at East Hill Health Center in Kent").
    location_name: str | None = None
    #: One service at several locations: V2 returns one hit per location, each with its own
    #: service id, so code groups them by service name and organization.
    service_key: str | None = None
    schedule: str | None = None
    minimum_age: float | None = None
    maximum_age: float | None = None
    #: The source 211 of the record.
    attribution: str | None = None
    #: The sent need codes this service covers, from the hit's `matched_needs`.
    matched_needs: list[str] = Field(default_factory=list)
    distance_miles: float | None = None
    #: How a widened search found it: `area` (the same need, farther out) or `need` (a
    #: broader or general need, near the person). None for the first search.
    found_by: Literal["area", "need"] | None = None
    #: Opens Google Maps directions. Built by the agent; it never goes back through it.
    directions_url: str | None = None
    #: For a service with no pin, once the person's area is known: whether its service area
    #: covers that area (None: not known). A pinned service has a distance instead.
    serves_area: bool | None = None
    #: The full record, fetched once the agent lists the service. None until then, or when
    #: the fetch failed: the card then shows what the search sent.
    details: ResourceDetails | None = None


class PlanNeed(BaseModel):
    code: str
    label: str
    #: Who put the need in the plan: the model, a tapped answer, or V2's own guess.
    #: Only the first two are sent as `needs=`.
    origin: Literal["model", "answer", "v2_inferred"] = "model"
    urgency: Urgency = "U-X"
    barriers: list[CodeNote] = Field(default_factory=list)
    #: The search query written for this need's urgency group, as sent to V2.
    query: str | None = None
    #: The exact V2 URL the candidates came from. It holds no key.
    v2_url: str | None = None
    #: Every hit for this need so far, newest search first (the pool the list is drawn from).
    candidates: list[Resource] = Field(default_factory=list)
    #: The person's list for this need: candidate ids, best first. The agent edits it with
    #: present_plan; the page draws it in place, so a service is never shown twice.
    shown: list[str] = Field(default_factory=list)
    #: After a widened search: services near the person that are not an exact match but may
    #: help or refer them on, shown as their own group. `shown` then holds the exact matches,
    #: wherever they are.
    nearby: list[str] = Field(default_factory=list)
    #: Which group leads, judged by the agent from the kind of help: `nearby` when it must be
    #: close (in-home, daily), `exact` when travel or a call is fine.
    lead: Literal["exact", "nearby"] = "exact"
    #: The location the person picked for a service offered at several: service_key -> id.
    picked: dict[str, str] = Field(default_factory=dict)
    #: Resources the person added from a card.
    resources: list[Resource] = Field(default_factory=list)
    #: V2's echo for the need and for its urgency.
    intent: IntentEcho | None = None
    urgency_intent: IntentEcho | None = None
    turn: int = 0
    #: One need at a time: `active` is the one being worked on, `waiting` ones come after
    #: it, most urgent first, and `done` ones the person moved on from.
    status: Literal["waiting", "active", "done"] = "waiting"
    #: Whether the help is at, or comes from, a place near the person (sune.place_needs).
    needs_place: bool = False


class V2Call(BaseModel):
    """One V2 call, so anyone can rerun it with their own key."""

    url: str
    #: `place_lookup` is the Regions typeahead, `place_outline` one Region's GeoJSON.
    #: `resource_details` is the batch fetch of the listed services' full records.
    #: `tenant_states` is the one search that learns which states the tenant serves.
    purpose: Literal["search", "emergency_check", "place_lookup", "place_outline", "resource_details", "tenant_states"]
    status: int = 200
    urgency: str | None = None
    needs: list[str] = Field(default_factory=list)
    query: str | None = None
    total: int | None = None
    weak_match: bool = False
    turn: int = 0


class SearchSignal(BaseModel):
    """A search that needed help, kept for reporting.

    `widened`: nothing covered the need until the search was loosened (the area, then the
    need). `service_gap`: nothing covered it even then; a sign the data, or the service, is
    missing in that area. `reassessed`: the agent corrected a need it had recorded, from what
    it learned since (`steps` says from what to what).
    """

    kind: Literal["widened", "service_gap", "reassessed"]
    need_code: str
    need_label: str
    #: The area the person gave, when there was one.
    place: str | None = None
    #: What was loosened, in order: "area: 98119 — Seattle, WA → anywhere".
    steps: list[str] = Field(default_factory=list)
    query: str | None = None
    #: The last call made, so the search can be rerun.
    url: str | None = None
    #: Who judged it: `code` (V2 matched nothing to the need) or `agent` (the model read the
    #: results and found none that help).
    judged_by: Literal["code", "agent"] = "code"
    turn: int = 0


class CarePlan(BaseModel):
    tenant_id: str = ""
    locale: str = "en"
    #: S-DIR-* and S-REL-*: shown as coming soon, not sent.
    stance_direction: CodeNote | None = None
    stance_relationship: CodeNote | None = None
    #: E-* codes shared across needs: shown as coming soon; some add a query word.
    characteristics: list[CodeNote] = Field(default_factory=list)
    needs: list[PlanNeed] = Field(default_factory=list)
    #: Every need has a service in the plan, or the person moved past it: the agent closed the
    #: plan, and the page offers the PDF and what to look at next.
    ready: bool = False
    #: Declined options, sent as `passed_needs`. V2 stops offering them.
    passed_needs: list[str] = Field(default_factory=list)
    #: Resource ids the person dismissed. Hidden by the agent: V2 cannot exclude a resource.
    dismissed: list[str] = Field(default_factory=list)
    case_notes: list[CaseNote] = Field(default_factory=list)
    place: Place | None = None
    #: The person chose to search without giving a place. Never asked again.
    place_declined: bool = False
    #: The need being worked on now. Searches and cards are for this need only.
    focus: str | None = None
    #: The person picked the focus themselves: urgency does not take it back (safety in
    #: danger still does). Cleared when they move on with Next need.
    focus_pinned: bool = False
    #: The person said they are in danger, or the agent heard it. Searches send `urgency=U-0`.
    danger: bool = False
    #: The one word E-BAR-ACCESS adds to queries, picked by the model from its detail.
    access_word: str | None = None
    #: Searches that were widened, or found a likely service gap. See SearchSignal.
    signals: list[SearchSignal] = Field(default_factory=list)
    #: Need codes taken off the case on purpose (a corrected reading): never put back.
    retired: list[str] = Field(default_factory=list)
    #: Follow-up question ids the person answered in their own words, not with a tap: the
    #: page closes them as it does a tapped one.
    answered: list[str] = Field(default_factory=list)

    def need(self, code: str) -> PlanNeed | None:
        return next((n for n in self.needs if n.code == code), None)

    @property
    def active_need(self) -> PlanNeed | None:
        """The need being worked on now (`focus`), if any."""
        return self.need(self.focus) if self.focus else None
