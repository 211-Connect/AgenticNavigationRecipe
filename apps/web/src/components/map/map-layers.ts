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
const LAYER = {
  plan: 'care-plan-sites-plan',
  step: 'care-plan-sites-step',
  active: 'care-plan-sites-active',
  rank: 'care-plan-sites-rank',
  alt: 'care-plan-sites-alt',
} as const;
/** A step's circle with its number on the list, drawn like Norse's count circles. */
const RANK_IMAGE = 'care-plan-rank';
const RANK_RADIUS_PX = 10;
const HAS_RANK: ExpressionSpecification = ['>', ['get', 'rank'], 0];
/** A circle under a number: invisible to the eye, still found by a hit test. */
const HIT_OPACITY = 0.01;
export const HIT_LAYERS = [LAYER.step, LAYER.alt, LAYER.plan];

/** Circle radius by zoom: small when zoomed out, so density shows instead of a blot. */
const RADIUS_STOPS: [number, number][] = [[5, 3], [8, 4.5], [11, 7.5], [14, 10]];
const RADIUS: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], ...RADIUS_STOPS.flat()];

/**
 * A radius by zoom whose value at each stop may depend on the feature. MapLibre takes
 * `['zoom']` only as the input of a top-level interpolate, so the feature's own case goes
 * inside each stop, never around the curve (Norse's byZoom). A layer with the zoom nested
 * is refused, silently, and with it every hit test on its circles.
 */
const radiusBy = (atStop: (radius: number) => ExpressionSpecification | number): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], ...RADIUS_STOPS.flatMap(([zoom, radius]) => [zoom, atStop(radius)])] as ExpressionSpecification;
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
    /** A number on a light circle: the primary, nearly halfway to black (Norse). */
    onSubtle: hex(mix(primary, [0, 0, 0], 0.45)),
  };
}

function bestRank(site: MapSite): number {
  const best = Math.min(...site.services.map((s) => (s.tone !== 'plan' && s.rank ? s.rank : Infinity)));
  return Number.isFinite(best) ? best : 0;
}

export const toFeatures = (sites: MapSite[]): GeoJSON.FeatureCollection<GeoJSON.Point> => ({
  type: 'FeatureCollection',
  features: sites.map((site) => ({
    type: 'Feature',
    properties: {
      key: site.key,
      tone: site.tone,
      services: site.services.length,
      // The site's best place on the list; 0 for the plan's.
      rank: bestRank(site),
    },
    geometry: { type: 'Point', coordinates: site.coordinates },
  })),
});

/**
 * Draws a numbered circle at the screen's pixel density: a ring outside the radius, as a
 * circle layer draws its stroke, and the number centred on its own ink (Norse drawCountImage).
 */
function drawRank(rank: number, fill: string, ringColor = '#ffffff', textColor = '#ffffff') {
  const ratio = Math.min(3, Math.max(1, Math.ceil(window.devicePixelRatio)));
  const ring = LIST_RING_PX;
  const size = 2 * Math.ceil(RANK_RADIUS_PX + ring + 1);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * ratio;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.scale(ratio, ratio);
  const center = size / 2;
  context.beginPath();
  context.arc(center, center, RANK_RADIUS_PX + ring / 2, 0, 2 * Math.PI);
  context.fillStyle = fill;
  context.fill();
  context.lineWidth = ring;
  context.strokeStyle = ringColor;
  context.stroke();
  const text = rank > 99 ? '99+' : String(rank);
  context.font = `600 ${rank > 9 ? 9.5 : 11}px ${getComputedStyle(document.body).fontFamily}`;
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillStyle = textColor;
  const metrics = context.measureText(text);
  context.fillText(text, center, center + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2);
  return { image: context.getImageData(0, 0, canvas.width, canvas.height), pixelRatio: ratio };
}

const withImages = new WeakSet<MapLibreMap>();
function provideRankImages(map: MapLibreMap, colors: { primary: string; subtle: string; onSubtle: string }) {
  if (withImages.has(map)) return;
  withImages.add(map);
  map.on('styleimagemissing', ({ id }: { id: string }) => {
    const [prefix, tone, value] = id.split('/');
    if (prefix !== RANK_IMAGE || map.hasImage(id)) return;
    // Another location: the light circle with a primary ring, and its number dark on it.
    const drawn = tone === 'alt'
      ? drawRank(Number(value), colors.subtle, colors.primary, colors.onSubtle)
      : drawRank(Number(value), colors.primary);
    if (drawn) map.addImage(id, drawn.image, { pixelRatio: drawn.pixelRatio });
  });
}

export function setSites(map: MapLibreMap, sites: MapSite[]) {
  const data = toFeatures(sites);
  const source = map.getSource<GeoJSONSource>(SITES);
  if (source) {
    source.setData(data);
    return;
  }
  const colors = palette();
  provideRankImages(map, colors);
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
      // A numbered site's circle stays for hit tests, see-through under its number.
      'circle-radius': radiusBy((radius) => ['case', HAS_RANK, RANK_RADIUS_PX, radius]),
      // Not 0: MapLibre leaves a fully transparent circle out of hit tests.
      'circle-opacity': ['case', HAS_RANK, HIT_OPACITY, 1],
      'circle-stroke-opacity': ['case', HAS_RANK, 0, 1],
    },
  });
  // Other locations of a listed service: light, numbered like their service, under the list's.
  map.addLayer({
    id: LAYER.alt, type: 'circle', source: SITES, filter: ['==', ['get', 'tone'], 'alt'],
    paint: { 'circle-radius': RANK_RADIUS_PX, 'circle-opacity': HIT_OPACITY, 'circle-stroke-opacity': 0, 'circle-color': colors.subtle },
  });
  map.addLayer({
    id: LAYER.active, type: 'circle', source: ACTIVE,
    paint: {
      'circle-color': ['match', ['get', 'tone'], 'step', colors.primary, colors.subtle],
      'circle-stroke-color': ['match', ['get', 'tone'], 'step', '#ffffff', colors.primary],
      'circle-stroke-width': ['match', ['get', 'tone'], 'plan', 1, LIST_RING_PX],
      'circle-radius': radiusBy((radius) => [
        '+',
        ['case', ['==', ['get', 'tone'], 'plan'], radius, RANK_RADIUS_PX],
        ['case', ['get', 'selected'], SELECTED_GROWTH_PX, HOVER_GROWTH_PX],
      ]),
    },
  });
  // The numbers on top of all: the hovered or selected one grows a halo under its number.
  map.addLayer({
    id: LAYER.rank, type: 'symbol', source: SITES, filter: ['all', ['!=', ['get', 'tone'], 'plan'], HAS_RANK],
    layout: {
      'icon-image': ['concat', RANK_IMAGE, '/', ['get', 'tone'], '/', ['to-string', ['get', 'rank']]],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      // Higher keys draw later: number 1 on top.
      'symbol-sort-key': ['-', ['case', ['==', ['get', 'tone'], 'step'], 2000, 1000], ['get', 'rank']],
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
  const top = found.find((f) => f.layer.id === LAYER.step) ?? found.find((f) => f.layer.id === LAYER.alt) ?? found[0];
  return (top?.properties.key as string | undefined) ?? null;
}

/** The person's area under the circles: a faint fill and its outline. */
/**
 * The person's area, as the search sees it now. `widened`: the search went past it, so the
 * outline steps back (faint, dashed) and stays only as where they are.
 */
export function setAreaWidened(map: MapLibreMap, widened: boolean) {
  if (!map.getLayer(`${AREA}-line`)) return;
  map.setPaintProperty(`${AREA}-fill`, 'fill-opacity', widened ? 0.03 : AREA_FILL_OPACITY);
  map.setPaintProperty(`${AREA}-line`, 'line-opacity', widened ? 0.45 : 0.8);
  map.setPaintProperty(`${AREA}-line`, 'line-dasharray', widened ? [2, 2] : [1, 0]);
}

export function setArea(map: MapLibreMap, geometry: GeoJSON.Geometry | null) {
  for (const id of [`${AREA}-fill`, `${AREA}-line`]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(AREA)) map.removeSource(AREA);
  if (!geometry) return;
  map.addSource(AREA, { type: 'geojson', data: { type: 'Feature', geometry, properties: {} } });
  const beforeId = map.getLayer(LAYER.plan) ? LAYER.plan : undefined;
  map.addLayer({ id: `${AREA}-fill`, type: 'fill', source: AREA, paint: { 'fill-color': AREA_COLOR, 'fill-opacity': AREA_FILL_OPACITY } }, beforeId);
  map.addLayer({ id: `${AREA}-line`, type: 'line', source: AREA, paint: { 'line-color': AREA_COLOR, 'line-width': 2, 'line-opacity': 0.8 } }, beforeId);
}
