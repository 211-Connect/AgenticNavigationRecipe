/* eslint-disable */
// GENERATED from the agent's Pydantic models. Do not edit by hand.
// Change apps/api/src/care_plan_api/contract.py or packages/sune, then run: make types

/**
 * The root the TypeScript types are generated from.
 */
export interface UiContract {
  action: Action;
  answer: QuestionAnswer;
  question: QuestionPayload;
  show_emergency: ShowEmergencyArgs;
  show_resources: ShowResourcesArgs;
  state: SharedState;
}
/**
 * A tap on a card. Applied by a reducer node: no LLM call, no V2 call.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "Action".
 */
export interface Action {
  need_code?: string | null;
  resource_id: string;
  type: 'add' | 'dismiss' | 'remove';
}
/**
 * The resume value of an interrupt. A tap is applied as it is, with no LLM call.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "QuestionAnswer".
 */
export interface QuestionAnswer {
  other?: string | null;
  picked?: string[];
  skipped?: boolean;
}
/**
 * A question from V2, relayed. The stem, options and hotlines are V2's own.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "QuestionPayload".
 */
export interface QuestionPayload {
  allow_other?: boolean;
  hotlines?: Hotline[];
  id: string;
  kind: 'emergency' | 'question';
  multi_select?: boolean;
  none_of_these?: boolean;
  options?: QuestionOption[];
  placement: 'popup' | 'before_results' | 'with_results';
  stem: string;
  type: 'emergency' | 'urgency' | 'need';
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
 * via the `definition` "QuestionOption".
 */
export interface QuestionOption {
  description?: string | null;
  label: string;
  parameter: 'needs' | 'passed_needs' | 'urgency';
  results_count?: number | null;
  value: string;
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
  stem: string;
  v2_url?: string | null;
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
  directions_url?: string | null;
  distance_miles?: number | null;
  email?: string | null;
  id: string;
  matched_needs?: string[];
  maximum_age?: number | null;
  minimum_age?: number | null;
  name: string;
  organization?: string | null;
  phone?: string | null;
  schedule?: string | null;
  website?: string | null;
}
/**
 * The agent state the page shares. The page writes only `actions` and `mode`.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "SharedState".
 */
export interface SharedState {
  actions?: Action[];
  care_plan?: CarePlan;
  mode?: 'agent_led' | 'relay';
  v2_calls?: V2Call[];
}
/**
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "CarePlan".
 */
export interface CarePlan {
  access_word?: string | null;
  case_notes?: CaseNote[];
  characteristics?: CodeNote[];
  danger?: boolean;
  dismissed?: string[];
  locale?: string;
  needs?: PlanNeed[];
  passed_needs?: string[];
  place?: Place | null;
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
  origin?: 'model' | 'answer' | 'v2_inferred';
  query?: string | null;
  resources?: Resource[];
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
  coords?: [number, number] | null;
  label?: string | null;
  region?: string[];
}
/**
 * One V2 call, so anyone can rerun it with their own key.
 *
 * This interface was referenced by `UiContract`'s JSON-Schema
 * via the `definition` "V2Call".
 */
export interface V2Call {
  needs?: string[];
  purpose: 'search' | 'emergency_check';
  query?: string | null;
  status?: number;
  total?: number | null;
  turn?: number;
  urgency?: string | null;
  url: string;
  weak_match?: boolean;
}
