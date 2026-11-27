'use client';

import maplibregl, { AttributionControl, LngLatBounds, Marker, Popup, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MonitorSmartphone, Minus, Plus, X, Expand } from 'lucide-react';
import { Protocol } from 'pmtiles';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useCarePlan } from '@/lib/care-plan-context';
import { revealRow, useHighlight } from '@/lib/highlight';
import { boundsOf, mapData, type MapService, type MapSite } from '@/lib/map-data';
import { cn } from '@/lib/utils';

import { MapSitePopup, ServicePopup } from './map-popup';
import { setActive, setArea, setAreaWidened, setSites, siteAt } from './map-layers';

/**
 * The care plan on a map, drawn the way Norse draws its search map: MapLibre on the same
 * style (`NEXT_PUBLIC_MAPLIBRE_STYLE_URL`, pmtiles), the same circles, popup card, zoom
 * buttons, legend and search-area outline. Without a style URL it draws on a plain
 * background, so pins and the area still show.
 */
const STYLE_URL = process.env.NEXT_PUBLIC_MAPLIBRE_STYLE_URL;
const BLANK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef0f2' } }],
};
/** The continental US, until there is something to frame. */
const START: { center: [number, number]; zoom: number } = { center: [-98.5, 39.8], zoom: 3 };
const POPUP_MARGIN_PX = 8;
const POPUP_WIDTH_PX = 240;
const SITE_POPUP_WIDTH_PX = 320;
const ZOOM_BUTTON =
  'flex size-11 items-center justify-center transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none focus-visible:ring-inset md:size-8';

// Lets MapLibre load pmtiles from one hosted file (https://docs.protomaps.com/pmtiles/maplibre).
let protocolAdded = false;
function addPmtiles() {
  if (protocolAdded) return;
  maplibregl.addProtocol('pmtiles', new Protocol().tile);
  protocolAdded = true;
}

type OpenPopup = { element: HTMLDivElement; key: string; service?: MapService; popup: Popup };

/**
 * `scope`: how far the search reaches now. `anywhere` (a widened search): the area outline
 * steps back, the map zooms out to show the wider search, and a chip says so.
 */
export function CarePlanMap({ className, needCode, scope = 'place', broad }: {
  className?: string; needCode?: string | null; scope?: 'place' | 'anywhere'; broad?: string | null;
}) {
  const { plan, act } = useCarePlan();
  const data = useMemo(() => mapData(plan, needCode), [plan, needCode]);
  const actRef = useRef(act);
  actRef.current = act;
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const sitesRef = useRef(new Map<string, MapSite>());
  const hoveredRef = useRef<MapSite | null>(null);
  const userMarker = useRef<Marker | null>(null);
  const lastFit = useRef<string | null>(null);
  const pendingFit = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenPopup | null>(null);
  const openRef = useRef<OpenPopup | null>(null);
  openRef.current = open;
  // Pointing at a pin lifts its row in the list, and the reverse.
  const { id: highlighted, setId: setHighlighted, selected: selectedKey, select } = useHighlight();
  const selectedKeyRef = useRef(selectedKey);
  selectedKeyRef.current = selectedKey;
  const setHighlightedRef = useRef(setHighlighted);
  setHighlightedRef.current = setHighlighted;
  const selectRef = useRef(select);
  selectRef.current = select;
  const [tip, setTip] = useState<{ x: number; y: number; label: string; hint: string } | null>(null);

  /** The site of the row the person opened: its chosen location, drawn active. */
  const selected = () => {
    const key = selectedKeyRef.current;
    if (!key) return null;
    for (const site of sitesRef.current.values()) {
      if (site.services.some((s) => s.tone === 'step' && (s.serviceKey ?? s.id) === key)) return site;
    }
    return null;
  };

  const closePopup = useCallback(() => openRef.current?.popup.remove(), []);

  const openSite = useCallback((key: string) => {
    const map = mapRef.current;
    const site = sitesRef.current.get(key);
    if (!map || !site) return;
    openRef.current?.popup.remove();
    const element = document.createElement('div');
    const width = site.services.length > 1 ? SITE_POPUP_WIDTH_PX : POPUP_WIDTH_PX;
    const box = map.getContainer().getBoundingClientRect();
    element.style.width = `${Math.min(width, box.width - 2 * POPUP_MARGIN_PX)}px`;
    element.style.setProperty('--map-popup-max-height', `${box.height - 2 * POPUP_MARGIN_PX}px`);
    const popup = new Popup({ closeButton: false, maxWidth: 'none', focusAfterOpen: false, offset: 12 })
      .setLngLat(site.coordinates)
      .setDOMContent(element)
      .addTo(map);
    popup.on('close', () => {
      setOpen((current) => (current?.popup === popup ? null : current));
      if (mapRef.current?.style) setActive(mapRef.current, hoveredRef.current, null);
    });
    setActive(map, hoveredRef.current, site);
    setOpen({ element, key, popup });
  }, []);

  // ---- the map itself, once ----
  useEffect(() => {
    if (!container.current) return;
    addPmtiles();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current,
        style: STYLE_URL || BLANK_STYLE,
        ...START,
        attributionControl: false,
        trackResize: true,
      });
    } catch (err) {
      setError(String((err as Error)?.message ?? '').includes('WebGL') ? 'WebGL is not supported on this device' : 'Failed to load map');
      return;
    }
    mapRef.current = map;
    map.addControl(
      new AttributionControl({ compact: true, customAttribution: '<a href="https://maplibre.org/" target="_blank">MapLibre</a>' }),
      'bottom-right',
    );
    map.once('load', () => setLoaded(true));
    // For e2e tests, which cannot see into the canvas (as in Norse): the layers MapLibre
    // accepted (it refuses a bad one silently, and its pins stop answering the mouse), and
    // where on screen each numbered pin is.
    map.on('idle', () => {
      const element = container.current;
      if (!element || !map.style) return;
      element.dataset.layers = (map.getStyle().layers ?? []).map((l) => l.id).filter((id) => id.startsWith('care-plan')).join(' ');
      element.dataset.pins = [...sitesRef.current.values()]
        .filter((site) => site.tone !== 'plan')
        .map((site) => {
          const at = map.project(site.coordinates);
          return `${site.services[0].id}@${Math.round(at.x)},${Math.round(at.y)}`;
        })
        .join(' ');
    });
    map.on('error', (event) => {
      if (String(event.error?.message ?? '').includes('WebGL')) setError('WebGL is not supported on this device');
    });
    map.on('mousemove', (event) => {
      const key = siteAt(map, event.point);
      const site = key ? sitesRef.current.get(key) ?? null : null;
      if (site?.key === hoveredRef.current?.key) return;
      hoveredRef.current = site;
      map.getCanvas().style.cursor = site ? 'pointer' : '';
      setActive(map, site, selected());
      setHighlightedRef.current(site ? site.services[0].id : null);
      // A label at the pin: what it is, before a click opens its details.
      if (site) {
        const at = map.project(site.coordinates);
        const first = site.services[0];
        setTip({
          x: at.x,
          y: at.y,
          label: site.services.length > 1 ? `${site.services.length} services here` : first.name,
          hint: first.tone === 'alt' ? `Another location of #${first.rank} · click to use it` : 'Click for details',
        });
      } else {
        setTip(null);
      }
    });
    map.on('mouseout', () => {
      hoveredRef.current = null;
      setTip(null);
      setHighlightedRef.current(null);
    });
    map.on('movestart', () => setTip(null));
    map.on('click', (event) => {
      const key = siteAt(map, event.point);
      if (!key) return;
      setTip(null);
      // A pin opens its row: the list holds the details and the actions, so the map stays
      // a map. Another location of a listed service becomes the one the list shows.
      const site = sitesRef.current.get(key);
      const service = site?.services.find((s) => s.tone !== 'plan') ?? site?.services[0];
      if (!service) return;
      if (service.tone === 'alt') actRef.current({ type: 'pick_location', resource_id: service.id, need_code: service.needCode });
      selectRef.current(service.serviceKey ?? service.id);
      revealRow(service.id);
    });
    // The map is hidden behind the chat on a phone: it has a size only once shown.
    const observer = new ResizeObserver(() => {
      map.resize();
      if (pendingFit.current && container.current?.clientWidth) {
        pendingFit.current = false;
        lastFit.current = null;
        map.fire('care-plan-refit');
      }
    });
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      lastFit.current = null;
      setLoaded(false);
    };
  }, [openSite]);

  // ---- what the plan holds ----
  const draw = useCallback(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    sitesRef.current = new Map(data.sites.map((site) => [site.key, site]));
    setSites(map, data.sites);
    setArea(map, (data.area?.geometry as GeoJSON.Geometry | undefined) ?? null);
    // A popup whose place is gone closes; one still there keeps its service's new state.
    if (openRef.current && !sitesRef.current.has(openRef.current.key)) openRef.current.popup.remove();
    setActive(map, hoveredRef.current && sitesRef.current.get(hoveredRef.current.key) ? hoveredRef.current : null, selected());

    userMarker.current?.remove();
    userMarker.current = data.user ? new Marker({ color: '#eab308', scale: 0.72 }).setLngLat(data.user).addTo(map) : null;

    // Frame the area and this step's options: an area search also lists services that only
    // serve the area, so a pin can sit outside its outline. Without either, the plan's pins.
    const fitKey = [data.area?.id ?? '', ...data.sites.map((s) => s.key).sort(), data.user?.join() ?? ''].join('|');
    if (fitKey === lastFit.current) return;
    if (!container.current?.clientWidth) {
      pendingFit.current = true;
      return;
    }
    lastFit.current = fitKey;
    const areaBounds = data.area ? boundsOf(data.area.geometry) : null;
    const stepPoints = data.sites.filter((s) => s.tone === 'step').map((s) => s.coordinates);
    const points = [
      ...(areaBounds ?? []),
      ...(stepPoints.length ? stepPoints : data.sites.map((s) => s.coordinates)),
      ...(data.user ? [data.user] : []),
    ];
    if (points.length === 0) return;
    const bounds = points.reduce((b, p) => b.extend(p), new LngLatBounds(points[0], points[0]));
    map.fitBounds(bounds, {
      padding: areaBounds ? 40 : 50,
      animate: false,
      maxZoom: areaBounds ? 14 : points.length <= 2 ? 15 : 13,
    });
  }, [data, loaded]);

  useEffect(draw, [draw]);

  // The search widened: the outline steps back and the view opens out, so the map shows
  // the search growing. Back to the area when a search is near the person again.
  const widened = scope === 'anywhere' && Boolean(data.area);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    setAreaWidened(map, widened);
    if (widened && data.sites.filter((s) => s.tone === 'step').length === 0) {
      map.easeTo({ zoom: Math.min(map.getZoom(), 6.4), duration: 1200 });
    }
  }, [widened, loaded, data]);

  // The row the person opened is the active pin, brought into view.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const site = selected();
    setActive(map, hoveredRef.current, site);
    if (site && !map.getBounds().contains(site.coordinates)) map.easeTo({ center: site.coordinates, duration: 400 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, loaded, data]);

  // A row pointed at in the list lifts its pin.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const site = highlighted ? data.sites.find((s) => s.services.some((x) => x.id === highlighted)) ?? null : null;
    hoveredRef.current = site;
    setActive(map, site, selected());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlighted, loaded, data]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.on('care-plan-refit', draw);
    return () => void map.off('care-plan-refit', draw);
  }, [draw]);

  // MapLibre placed the popup while it was empty. Once it has its real size, place it again
  // (which can flip it below the pin) and pan just enough to show it whole, as Norse does.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const map = mapRef.current;
      if (!map) return;
      open.popup.setLngLat(open.popup.getLngLat());
      const mapBox = map.getContainer().getBoundingClientRect();
      const box = open.popup.getElement().getBoundingClientRect();
      const over = (start: number, end: number, min: number, max: number) =>
        Math.max(0, end + POPUP_MARGIN_PX - max) || Math.min(0, start - POPUP_MARGIN_PX - min);
      const dx = over(box.left, box.right, mapBox.left, mapBox.right);
      const dy = over(box.top, box.bottom, mapBox.top, mapBox.bottom);
      if (dx || dy) map.panBy([dx, dy], { duration: 200 });
      (open.element.firstElementChild as HTMLElement | null)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const zoomBy = (direction: 1 | -1) => (direction > 0 ? mapRef.current?.zoomIn() : mapRef.current?.zoomOut());
  // From this render's data, not the ref: the ref catches up in an effect, after it.
  const openSiteNow = open ? data.sites.find((site) => site.key === open.key) : undefined;
  const label = open?.service?.name ?? (openSiteNow?.services.length === 1 ? openSiteNow.services[0].name : `${openSiteNow?.services.length ?? 0} services`);

  return (
    <div className={cn('relative size-full overflow-hidden bg-[#eef0f2]', className)} role="region" aria-label="Map of services">
      {error ? (
        <div className="flex size-full items-center justify-center p-6 text-center text-sm text-muted-foreground" data-testid="map-error">
          {error}. The services are listed in the chat.
        </div>
      ) : (
        <>
          <div
            ref={container}
            className="size-full"
            data-testid="care-plan-map"
            data-sites={data.sites.length}
            data-step-sites={data.sites.filter((s) => s.tone === 'step').length}
            data-area={data.area?.name ?? ''}
            data-virtual={data.unmapped.virtual}
            data-loaded={loaded ? 'true' : 'false'}
          />
          <div
            role="group"
            aria-label="Map zoom"
            className="absolute top-2 right-2 flex flex-col overflow-hidden rounded-md border border-border bg-white/95 shadow-sm"
          >
            <button type="button" onClick={() => zoomBy(1)} aria-label="Zoom in" title="Zoom in" className={ZOOM_BUTTON}>
              <Plus aria-hidden className="size-4" />
            </button>
            <button type="button" onClick={() => zoomBy(-1)} aria-label="Zoom out" title="Zoom out" className={cn(ZOOM_BUTTON, 'border-t border-border')}>
              <Minus aria-hidden className="size-4" />
            </button>
          </div>
          {(widened || broad) && (
            <p
              data-testid="map-scope"
              className="toast pointer-events-none absolute top-2 left-2 flex items-center gap-1.5 rounded-lg border border-white/80 bg-white/85 px-2.5 py-1 text-xs font-medium text-brand shadow-sm backdrop-blur"
            >
              <Expand className="size-3.5" aria-hidden="true" />
              {broad ? `Broader need: ${broad}` : `Searching beyond ${data.area?.name ?? 'your area'}`}
            </p>
          )}
          {tip && (
            <div
              role="tooltip"
              data-testid="map-tooltip"
              className="pointer-events-none absolute z-[3] max-w-60 -translate-x-1/2 -translate-y-[calc(100%+14px)] rounded-md border border-border bg-white px-2 py-1 text-xs shadow-md"
              style={{ left: tip.x, top: tip.y }}
            >
              <p className="font-semibold leading-snug">{tip.label}</p>
              <p className="text-muted-foreground">{tip.hint}</p>
            </div>
          )}
          {data.area?.attribution && (
            <p className="pointer-events-none absolute bottom-1 left-2 text-[10px] text-muted-foreground">{data.area.attribution}</p>
          )}
          {open &&
            openSiteNow &&
            createPortal(
              <div
                tabIndex={-1}
                role="dialog"
                aria-modal="false"
                aria-label={`${label} details`}
                className="relative outline-none"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') closePopup();
                }}
              >
                <button
                  type="button"
                  aria-label={`Close details for ${label}`}
                  onClick={closePopup}
                  className="absolute top-1.5 right-1.5 z-10 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
                {open.service ? (
                  <ServicePopup service={openSiteNow.services.find((s) => s.id === open.service!.id) ?? open.service} />
                ) : (
                  <MapSitePopup site={openSiteNow} onPick={(service) => setOpen({ ...open, service })} />
                )}
              </div>,
              open.element,
            )}
        </>
      )}
    </div>
  );
}
