/* eslint-disable */
// GENERATED from the agent's Pydantic models. Do not edit by hand.
// Change apps/api/src/care_plan_api/contract.py or packages/sune, then run: make types

/**
 * The root the TypeScript types are generated from.
 */
export interface UiContract {
  action: Action;
  ask_emergency: SafetyCheckArgs;
  ask_place: AskPlaceArgs;
  show_emergency: ShowEmergencyArgs;
  show_followups: ShowFollowupsArgs;
  show_resources: ShowResourcesArgs;
  state: SharedState;
  tap: Tap;
}
/**
 * A tap on a card.
 *
 * `add`, `dismiss`, `remove` and `pick_location` (one location of a service offered at
 * several) are applied by code: no LLM call, no V2 call.
 * `next_need` closes the active need and starts the next one; `skip_place` searches the
 * active need without a place; `focus_need` makes a waiting need the active one, because
 * the person picked it. All three start the agent, with no ack and no triage.
 * `show_more` asks V2 for the next page of the active need's search and adds what is new
 * to the end of its list, in code: no model call.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "Action".
 */
export interface Action {
  need_code?: string | null;
  resource_id?: string;
  type: 'add' | 'dismiss' | 'remove' | 'next_need' | 'skip_place' | 'pick_location' | 'focus_need' | 'show_more';
}
/**
 * V2's safety check, the `ask_emergency` card: a safety valve, not how the agent asks.
 *
 * The agent's own questions are follow-ups (`show_followups`). This one comes from V2's
 * emergency detection on the person's words (triage). Stem, options and hotlines are V2's own.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "SafetyCheckArgs".
 */
export interface SafetyCheckArgs {
  hotlines?: Hotline[];
  id: string;
  options?: SafetyOption[];
  placement: 'popup' | 'before_results' | 'with_results';
  stem: string;
  v2_url?: string | null;
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "Hotline".
 */
export interface Hotline {
  label: string;
  number: string;
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "SafetyOption".
 */
export interface SafetyOption {
  description?: string | null;
  label: string;
  value: string;
}
/**
 * The place question for one need. Written by code, never by the model.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "AskPlaceArgs".
 */
export interface AskPlaceArgs {
  kind?: 'visit' | 'comes_to_you';
  need_code: string;
  need_label: string;
  note: string;
  optional?: boolean;
  stem: string;
}
/**
 * The hotlines, exactly as V2 sent them. `popup` blocks the chat until closed.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "ShowEmergencyArgs".
 */
export interface ShowEmergencyArgs {
  hotlines?: Hotline[];
  placement?: 'popup' | 'before_results' | 'with_results';
  replaces?: string | null;
  stem: string;
  v2_url?: string | null;
}
/**
 * Follow-up questions. The model wrote them; code checked them against the library.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "ShowFollowupsArgs".
 */
export interface ShowFollowupsArgs {
  need_code?: string | null;
  purpose?: 'clarify' | 'refine' | 'explore';
  questions?: FollowUpQuestion[];
  ui?: string;
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "FollowUpQuestion".
 */
export interface FollowUpQuestion {
  choices?: FollowUpChoice[];
  id: string;
  multi?: boolean;
  purpose?: 'clarify' | 'refine' | 'explore';
  stem: string;
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "FollowUpChoice".
 */
export interface FollowUpChoice {
  label: string;
  value: string;
}
/**
 * One group of resource cards: the candidates for one need.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "ShowResourcesArgs".
 */
export interface ShowResourcesArgs {
  need_code: string;
  need_label: string;
  query?: string | null;
  resources?: Resource[];
  total?: number | null;
  ui?: string;
  urgency: string;
  urgency_label: string;
  v2_url?: string | null;
  weak_match?: boolean;
}
/**
 * One service at one location, as a card shows it. Built from a V2 hit's `_source`.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "Resource".
 */
export interface Resource {
  address?: string | null;
  attribution?: string | null;
  coords?: [number, number] | null;
  description?: string | null;
  details?: ResourceDetails | null;
  directions_url?: string | null;
  distance_miles?: number | null;
  email?: string | null;
  found_by?: ('area' | 'need') | null;
  id: string;
  location_name?: string | null;
  location_note?: string | null;
  matched_needs?: string[];
  maximum_age?: number | null;
  minimum_age?: number | null;
  name: string;
  organization?: string | null;
  phone?: string | null;
  schedule?: string | null;
  serves_area?: boolean | null;
  service_at_location_id?: string | null;
  service_key?: string | null;
  virtual?: boolean;
  website?: string | null;
}
/**
 * The full record behind a hit, as Norse's resource page shows it.
 *
 * Fetched from `POST /resource/batch` (Norse-API), only for the services the agent put
 * on the person's list, so the search itself stays one call. Every value is the record's
 * own text; nothing here is written by the model.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "ResourceDetails".
 */
export interface ResourceDetails {
  accessibility?: string | null;
  address?: string | null;
  alert?: string | null;
  application_process?: string | null;
  attribution?: string | null;
  categories?: string[];
  contacts?: ContactLine[];
  description?: string | null;
  eligibility?: string | null;
  email?: string | null;
  fees?: string | null;
  hours?: string | null;
  interpretation_services?: string | null;
  languages?: string[];
  last_assured?: string | null;
  location_name?: string | null;
  organization_description?: string | null;
  organization_name?: string | null;
  organization_url?: string | null;
  page_url?: string | null;
  phones?: PhoneLine[];
  required_documents?: string[];
  service_area?: string | null;
  service_name?: string | null;
  transportation?: string | null;
  website?: string | null;
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "ContactLine".
 */
export interface ContactLine {
  email?: string | null;
  name?: string | null;
  phones?: PhoneLine[];
  title?: string | null;
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "PhoneLine".
 */
export interface PhoneLine {
  description?: string | null;
  number: string;
  type?: string | null;
}
/**
 * The agent state the page shares. The page writes only `actions` and `taps`.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "SharedState".
 */
export interface SharedState {
  actions?: Action[];
  care_plan?: CarePlan;
  taps?: Tap[];
  v2_calls?: V2Call[];
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "CarePlan".
 */
export interface CarePlan {
  access_word?: string | null;
  answered?: string[];
  case_notes?: CaseNote[];
  characteristics?: CodeNote[];
  danger?: boolean;
  dismissed?: string[];
  focus?: string | null;
  focus_pinned?: boolean;
  locale?: string;
  needs?: PlanNeed[];
  passed_needs?: string[];
  place?: Place | null;
  place_declined?: boolean;
  ready?: boolean;
  retired?: string[];
  signals?: SearchSignal[];
  stance_direction?: CodeNote | null;
  stance_relationship?: CodeNote | null;
  tenant_id?: string;
}
/**
 * Only what no SUNE code holds. Never sent to V2.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "CaseNote".
 */
export interface CaseNote {
  text: string;
  turn?: number;
}
/**
 * One recorded SUNE code, with the turn it came from.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "CodeNote".
 */
export interface CodeNote {
  code: string;
  detail?: string | null;
  label: string;
  sensitive?: boolean;
  turn?: number;
  value?: string | null;
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "PlanNeed".
 */
export interface PlanNeed {
  barriers?: CodeNote[];
  candidates?: Resource[];
  code: string;
  intent?: IntentEcho | null;
  label: string;
  lead?: 'exact' | 'nearby';
  nearby?: string[];
  needs_place?: boolean;
  origin?: 'model' | 'answer' | 'v2_inferred';
  picked?: {
    [k: string]: string;
  };
  query?: string | null;
  resources?: Resource[];
  shown?: string[];
  status?: 'waiting' | 'active' | 'done';
  turn?: number;
  urgency?: 'U-0' | 'U-1' | 'U-2' | 'U-3' | 'U-4' | 'U-X';
  urgency_intent?: IntentEcho | null;
  v2_url?: string | null;
}
/**
 * V2's echo for one value: who set it, and whether V2 uses it or would ask.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "IntentEcho".
 */
export interface IntentEcho {
  confidence?: number | null;
  source: string;
  state: string;
}
/**
 * A point or a region id, never a guessed radius.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "Place".
 */
export interface Place {
  attribution?: string | null;
  coords?: [number, number] | null;
  geometry?: {
    [k: string]: unknown;
  } | null;
  label?: string | null;
  region?: string[];
}
/**
 * A search that needed help, kept for reporting.
 *
 * `widened`: nothing covered the need until the search was loosened (the area, then the
 * need). `service_gap`: nothing covered it even then; a sign the data, or the service, is
 * missing in that area. `reassessed`: the agent corrected a need it had recorded, from what
 * it learned since (`steps` says from what to what).
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "SearchSignal".
 */
export interface SearchSignal {
  judged_by?: 'code' | 'agent';
  kind: 'widened' | 'service_gap' | 'reassessed';
  need_code: string;
  need_label: string;
  place?: string | null;
  query?: string | null;
  steps?: string[];
  turn?: number;
  url?: string | null;
}
/**
 * An answer tapped on a question. Held on the page during a run, then sent as input.
 *
 * An emergency tap is applied by code (`U-0` sets danger); a follow-up tap is told to the
 * agent. Neither is a new message, so triage does not run on it.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "Tap".
 */
export interface Tap {
  kind: 'emergency' | 'followup';
  picked?: string[];
  question_id: string;
  skipped?: boolean;
}
/**
 * One V2 call, so anyone can rerun it with their own key.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "V2Call".
 */
export interface V2Call {
  needs?: string[];
  purpose: 'search' | 'emergency_check' | 'place_lookup' | 'place_outline' | 'resource_details' | 'tenant_states';
  query?: string | null;
  status?: number;
  total?: number | null;
  turn?: number;
  urgency?: string | null;
  url: string;
  weak_match?: boolean;
}
