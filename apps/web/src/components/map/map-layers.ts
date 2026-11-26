import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap, MapGeoJSONFeature } from 'maplibre-gl';

import type { MapSite } from '@/lib/map-data';

/**
 * The result circles, styled as Norse draws them (Norse
 * src/app/(app)/shared/components/map/maplibre/points-layer.ts): GPU circles that grow with
 * the zoom, the list's results in the primary colour with a white ring, the others the
 * primary halfway to white with a primary ring, and the hovered or selected circle larger
 * on top. Here "the list" is this step's options, and "the others" the plan.
 */
const SITES = 'care-plan-sites';
const ACTIVE = 'care-plan-sites-active';
const LAYER = { plan: 'care-plan-sites-plan', step: 'care-plan-sites-step', active: 'care-plan-sites-active' } as const;
export const HIT_LAYERS = [LAYER.step, LAYER.plan];

/** Circle radius by zoom: small when zoomed out, so density shows instead of a blot. */
const RADIUS: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 5, 3, 8, 4.5, 11, 7.5, 14, 10];
/** Light circles are see-through zoomed out, so where they overlap reads darker. */
const SUBTLE_OPACITY: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 5, 0.55, 9, 1];
const SUBTLE_RING: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 5, 0.5, 8, 1];
const LIST_RING_PX = 1.5;
const HOVER_GROWTH_PX = 2;
const SELECTED_GROWTH_PX = 3;
/** Extra reach around the cursor, because a circle is smaller than a fingertip. */
const HIT_TOLERANCE_PX = 8;

/** The search area's outline and fill, and its legend swatch (Norse SEARCH_AREA_COLOR). */
export const AREA_COLOR = '#2563eb';
export const AREA_FILL_OPACITY = 0.08;
const AREA = 'care-plan-area';

type Rgb = [number, number, number];

function hslToRgb(h: number, s: number, l: number): Rgb {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

const hex = ([r, g, b]: Rgb) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const mix = (a: Rgb, b: Rgb, share: number): Rgb => [0, 1, 2].map((i) => a[i] * (1 - share) + b[i] * share) as Rgb;

/** The page's accent (`--brand`), as Norse reads its `--primary`. */
export function palette() {
  const raw = typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue('--brand');
  const match = raw.match(/hsl\(\s*([\d.]+)[\s,]+([\d.]+)%[\s,]+([\d.]+)%/);
  const primary: Rgb = match ? hslToRgb(+match[1], +match[2], +match[3]) : [37, 99, 235];
  return {
    primary: hex(primary),
    /** A circle outside the list: the primary, halfway to white. */
    subtle: hex(mix(primary, [255, 255, 255], 0.5)),
  };
}

export const toFeatures = (sites: MapSite[]): GeoJSON.FeatureCollection<GeoJSON.Point> => ({
  type: 'FeatureCollection',
  features: sites.map((site) => ({
    type: 'Feature',
    properties: { key: site.key, tone: site.tone, services: site.services.length },
    geometry: { type: 'Point', coordinates: site.coordinates },
  })),
});

export function setSites(map: MapLibreMap, sites: MapSite[]) {
  const data = toFeatures(sites);
  const source = map.getSource<GeoJSONSource>(SITES);
  if (source) {
    source.setData(data);
    return;
  }
  const colors = palette();
  map.addSource(SITES, { type: 'geojson', data });
  map.addSource(ACTIVE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  // The plan below, this step's options above it, the active circle above all.
  map.addLayer({
    id: LAYER.plan, type: 'circle', source: SITES, filter: ['==', ['get', 'tone'], 'plan'],
    paint: {
      'circle-color': colors.subtle, 'circle-stroke-color': colors.primary, 'circle-stroke-width': SUBTLE_RING,
      'circle-radius': RADIUS, 'circle-opacity': SUBTLE_OPACITY, 'circle-stroke-opacity': SUBTLE_OPACITY,
    },
  });
  map.addLayer({
    id: LAYER.step, type: 'circle', source: SITES, filter: ['==', ['get', 'tone'], 'step'],
    paint: {
      'circle-color': colors.primary, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': LIST_RING_PX,
      'circle-radius': RADIUS,
    },
  });
  map.addLayer({
    id: LAYER.active, type: 'circle', source: ACTIVE,
    paint: {
      'circle-color': ['match', ['get', 'tone'], 'step', colors.primary, colors.subtle],
      'circle-stroke-color': ['match', ['get', 'tone'], 'step', '#ffffff', colors.primary],
      'circle-stroke-width': ['match', ['get', 'tone'], 'step', LIST_RING_PX, 1],
      'circle-radius': ['+', RADIUS, ['case', ['get', 'selected'], SELECTED_GROWTH_PX, HOVER_GROWTH_PX]],
    },
  });
}

/** The hovered and the selected circle, drawn larger on top. */
export function setActive(map: MapLibreMap, hovered: MapSite | null, selected: MapSite | null) {
  const features = [
    ...(hovered && hovered.key !== selected?.key ? [{ site: hovered, selected: false }] : []),
    ...(selected ? [{ site: selected, selected: true }] : []),
  ].map(({ site, selected }) => ({
    type: 'Feature' as const,
    properties: { key: site.key, tone: site.tone, selected },
    geometry: { type: 'Point' as const, coordinates: site.coordinates },
  }));
  map.getSource<GeoJSONSource>(ACTIVE)?.setData({ type: 'FeatureCollection', features });
}

/** The topmost circle under a point: this step's, where it covers the plan's. */
export function siteAt(map: MapLibreMap, { x, y }: { x: number; y: number }): string | null {
  if (!map.getLayer(LAYER.step)) return null;
  const t = HIT_TOLERANCE_PX;
  const found: MapGeoJSONFeature[] = map.queryRenderedFeatures([[x - t, y - t], [x + t, y + t]], { layers: HIT_LAYERS });
  const top = found.find((f) => f.layer.id === LAYER.step) ?? found[0];
  return (top?.properties.key as string | undefined) ?? null;
}

/** The person's area under the circles: a faint fill and its outline. */
export function setArea(map: MapLibreMap, geometry: GeoJSON.Geometry | null) {
  for (const id of [`${AREA}-fill`, `${AREA}-line`]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(AREA)) map.removeSource(AREA);
  if (!geometry) return;
  map.addSource(AREA, { type: 'geojson', data: { type: 'Feature', geometry, properties: {} } });
  const beforeId = map.getLayer(LAYER.plan) ? LAYER.plan : undefined;
  map.addLayer({ id: `${AREA}-fill`, type: 'fill', source: AREA, paint: { 'fill-color': AREA_COLOR, 'fill-opacity': AREA_FILL_OPACITY } }, beforeId);
  map.addLayer({ id: `${AREA}-line`, type: 'line', source: AREA, paint: { 'line-color': AREA_COLOR, 'line-width': 2, 'line-opacity': 0.8 } }, beforeId);
}
