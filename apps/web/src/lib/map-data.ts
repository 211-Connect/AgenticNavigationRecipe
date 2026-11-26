import type { CarePlan, PlanNeed, Resource } from '@care-plan/ui-types';

import { groupsOf, listOf } from '@/lib/plan';

/**
 * What the map draws, from the shared care plan. Pure, so it is tested without a map.
 *
 * - **This step**: the list for the need being worked on now (`care_plan.focus`), dark,
 *   as Norse draws the results on the list's page. Each knows its place on the list.
 * - **In your plan**: services the person added for any need, light, as Norse draws the
 *   results on other pages.
 * - **The area**: the Region the person gave (its GeoJSON outline from the Regions API).
 * - **The person**: a point, only when they gave a street address.
 *
 * Services at one address share a circle (a "site"), as in Norse.
 */
/** `alt`: another location of a service on this step's list (light, with its number). */
export type MapTone = 'step' | 'alt' | 'plan';

export type MapService = {
  id: string;
  name: string;
  organization?: string | null;
  address?: string | null;
  phone?: string | null;
  distance?: number | null;
  directionsUrl?: string | null;
  needCode: string;
  needLabel: string;
  inPlan: boolean;
  tone: MapTone;
  /** Its number on the list, for this step's services and their other locations. */
  rank?: number;
  /** The service it is a location of, and how many locations it has. */
  serviceKey?: string;
  locations?: number;
};

export type MapSite = {
  /** The location to the metre: services of one address share it. */
  key: string;
  coordinates: [number, number];
  tone: MapTone;
  services: MapService[];
};

export type MapArea = {
  id: string;
  name: string;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
  attribution?: string | null;
};

export type MapData = {
  sites: MapSite[];
  area: MapArea | null;
  user: [number, number] | null;
  /** The need the dark circles are for, for the legend. */
  stepLabel: string | null;
  placeLabel: string | null;
  /** Services on the active need's list with no pin: virtual ones, and ones with no point. */
  unmapped: { virtual: number; other: number };
};

export const toPlaceKey = ([lng, lat]: [number, number]) => `${lng.toFixed(5)},${lat.toFixed(5)}`;

const isCoordinate = (value: unknown): value is [number, number] =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(value[0]) <= 180 &&
  Math.abs(value[1]) <= 90;

function stepNeed(plan: CarePlan, code?: string | null): PlanNeed | undefined {
  const needs = plan.needs ?? [];
  if (code) return needs.find((n) => n.code === code);
  if (plan.focus) return needs.find((n) => n.code === plan.focus);
  // Words only: the search service's own group.
  return needs.find((n) => n.code === 'N-X');
}

/** `needCode`: the need whose list is drawn dark; the active one when left out. */
export function mapData(plan: CarePlan | undefined, needCode?: string | null): MapData {
  const empty: MapData = { sites: [], area: null, user: null, stepLabel: null, placeLabel: null, unmapped: { virtual: 0, other: 0 } };
  if (!plan) return empty;
  const dismissed = new Set(plan.dismissed ?? []);
  const added = new Set((plan.needs ?? []).flatMap((n) => (n.resources ?? []).map((r) => r.id)));
  const services = new Map<string, { resource: Resource; service: MapService }>();

  const put = (resource: Resource, need: PlanNeed, tone: MapTone, rank?: number, locations?: number) => {
    if (dismissed.has(resource.id) || !isCoordinate(resource.coords)) return;
    const known = services.get(resource.id);
    // A service that is both an option now and in the plan is drawn as an option.
    const order: MapTone[] = ['step', 'alt', 'plan'];
    if (known && order.indexOf(known.service.tone) <= order.indexOf(tone)) return;
    services.set(resource.id, {
      resource,
      service: {
        id: resource.id,
        name: resource.name,
        organization: resource.organization,
        address: resource.address,
        phone: resource.phone,
        distance: resource.distance_miles,
        directionsUrl: resource.directions_url,
        needCode: need.code,
        needLabel: need.label,
        inPlan: added.has(resource.id),
        tone,
        rank,
        serviceKey: resource.service_key ?? resource.id,
        locations,
      },
    });
  };

  const step = stepNeed(plan, needCode);
  const list = listOf(step, plan.dismissed ?? []);
  // One service, one number: the chosen location is dark, its other locations light.
  for (const group of groupsOf(step, plan.dismissed ?? [])) {
    put(group.chosen, step!, 'step', group.rank, group.locations.length);
    for (const other of group.locations.slice(1)) put(other, step!, 'alt', group.rank, group.locations.length);
  }
  const unmapped = {
    virtual: list.filter((r) => r.virtual).length,
    other: list.filter((r) => !r.virtual && !isCoordinate(r.coords)).length,
  };
  for (const need of plan.needs ?? []) for (const resource of need.resources ?? []) put(resource, need, 'plan');

  const sites = new Map<string, MapSite>();
  for (const { resource, service } of services.values()) {
    const coordinates = resource.coords as [number, number];
    const key = toPlaceKey(coordinates);
    const site = sites.get(key);
    if (site) {
      site.services.push(service);
      if (service.tone === 'step' || (service.tone === 'alt' && site.tone === 'plan')) site.tone = service.tone;
    } else {
      sites.set(key, { key, coordinates, tone: service.tone, services: [service] });
    }
  }

  const place = plan.place;
  const geometry = place?.geometry as MapArea['geometry'] | undefined;
  const area =
    place && geometry && (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon')
      ? { id: place.region?.[0] ?? place.label ?? 'area', name: place.label ?? '', geometry, attribution: place.attribution }
      : null;
  // The person's own point: a street address. A Region's centroid is not where they are.
  const user = place && !place.region?.length && isCoordinate(place.coords) ? (place.coords as [number, number]) : null;

  return {
    sites: [...sites.values()],
    area,
    user,
    stepLabel: step && step.code !== 'N-X' ? step.label : step ? 'Your search' : null,
    placeLabel: place?.label ?? null,
    unmapped,
  };
}

/** South-west and north-east corners of every coordinate of a Polygon or MultiPolygon. */
export function boundsOf(geometry: MapArea['geometry']): [[number, number], [number, number]] | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const scan = (value: unknown): void => {
    if (isCoordinate(value)) {
      minX = Math.min(minX, value[0]); maxX = Math.max(maxX, value[0]);
      minY = Math.min(minY, value[1]); maxY = Math.max(maxY, value[1]);
    } else if (Array.isArray(value)) {
      value.forEach(scan);
    }
  };
  scan(geometry.coordinates);
  return minX === Infinity ? null : [[minX, minY], [maxX, maxY]];
}
