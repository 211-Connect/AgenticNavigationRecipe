import type { CarePlan, PlanNeed, Resource } from '@care-plan/ui-types';

import { listOf } from '@/lib/plan';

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
export type MapTone = 'step' | 'plan';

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
  /** Its number on the list, for this step's services. */
  rank?: number;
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
};

export const toPlaceKey = ([lng, lat]: [number, number]) => `${lng.toFixed(5)},${lat.toFixed(5)}`;

const isCoordinate = (value: unknown): value is [number, number] =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(value[0]) <= 180 &&
  Math.abs(value[1]) <= 90;

function stepNeed(plan: CarePlan): PlanNeed | undefined {
  const needs = plan.needs ?? [];
  if (plan.focus) return needs.find((n) => n.code === plan.focus);
  // Words only: the search service's own group.
  return needs.find((n) => n.code === 'N-X');
}

export function mapData(plan: CarePlan | undefined): MapData {
  const empty: MapData = { sites: [], area: null, user: null, stepLabel: null, placeLabel: null };
  if (!plan) return empty;
  const dismissed = new Set(plan.dismissed ?? []);
  const added = new Set((plan.needs ?? []).flatMap((n) => (n.resources ?? []).map((r) => r.id)));
  const services = new Map<string, { resource: Resource; service: MapService }>();

  const put = (resource: Resource, need: PlanNeed, tone: MapTone, rank?: number) => {
    if (dismissed.has(resource.id) || !isCoordinate(resource.coords)) return;
    const known = services.get(resource.id);
    // A service that is both an option now and in the plan is drawn as an option.
    if (known && (known.service.tone === 'step' || tone === 'plan')) return;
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
      },
    });
  };

  const step = stepNeed(plan);
  listOf(step, plan.dismissed ?? []).forEach((resource, i) => put(resource, step!, 'step', i + 1));
  for (const need of plan.needs ?? []) for (const resource of need.resources ?? []) put(resource, need, 'plan');

  const sites = new Map<string, MapSite>();
  for (const { resource, service } of services.values()) {
    const coordinates = resource.coords as [number, number];
    const key = toPlaceKey(coordinates);
    const site = sites.get(key);
    if (site) {
      site.services.push(service);
      if (service.tone === 'step') site.tone = 'step';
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
