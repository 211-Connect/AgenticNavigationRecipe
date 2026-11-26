'use client';

import { ChevronRight, Navigation, Plus } from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import type { MapService, MapSite } from '@/lib/map-data';
import { cn } from '@/lib/utils';

function Location({ address, distance }: { address?: string | null; distance?: number | null }) {
  if (!address && !distance) return null;
  return (
    <div className="flex flex-col gap-0.5 text-xs leading-relaxed text-muted-foreground">
      {address && <p>{address}</p>}
      {!!distance && <p>{`${distance.toFixed(1)} mi`}</p>}
    </div>
  );
}

/** Another location of a listed service: make it the one the list shows. */
function UseLocation({ service }: { service: MapService }) {
  const { act, running } = useCarePlan();
  if (service.tone !== 'alt') return null;
  return (
    <button
      type="button"
      data-testid="map-popup-use"
      disabled={running}
      onClick={() => act({ type: 'pick_location', resource_id: service.id, need_code: service.needCode })}
      className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}
    >
      Use this location
    </button>
  );
}

/** Add, as on the card. A service in the plan already says so. */
function AddButton({ service }: { service: MapService }) {
  const { act, running } = useCarePlan();
  if (service.tone === 'plan') return null;
  return (
    <button
      type="button"
      data-testid="map-popup-add"
      disabled={service.inPlan || running}
      onClick={() => act({ type: 'add', resource_id: service.id, need_code: service.needCode })}
      className={cn(buttonVariants({ variant: service.inPlan ? 'outline' : 'default' }), 'w-full')}
    >
      {service.inPlan ? 'Added' : (<><Plus className="size-4" aria-hidden="true" />Add to plan</>)}
    </button>
  );
}

/** One service: Norse's map popup, with this demo's actions. */
function ServicePopup({ service }: { service: MapService }) {
  return (
    <div data-testid="map-popup" className="flex flex-col gap-3 rounded-lg border border-border bg-white p-4 shadow-md">
      <div className="flex flex-col gap-0.5 pr-6">
        <p className="text-sm leading-snug font-semibold">{service.name}</p>
        {service.organization && <p className="text-xs text-muted-foreground">{service.organization}</p>}
      </div>
      <Location address={service.address} distance={service.distance} />
      <p className="text-xs text-muted-foreground">
        {service.tone === 'plan'
          ? `In your plan: ${service.needLabel}`
          : `${service.rank ? `#${service.rank} on your list for` : 'An option for'} ${service.needLabel.toLowerCase()}`}
        {service.tone === 'alt' && ' · another location'}
        {service.tone === 'step' && (service.locations ?? 1) > 1 && ` · 1 of ${service.locations} locations`}
      </p>
      <div className="flex flex-col gap-2">
        <AddButton service={service} />
        <UseLocation service={service} />
        {service.directionsUrl && (
          <a href={service.directionsUrl} target="_blank" rel="noopener" className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}>
            <Navigation className="size-4" aria-hidden="true" />
            Directions
          </a>
        )}
      </div>
    </div>
  );
}

/** Several services in one building: Norse's site popup, a list to pick from. */
export function MapSitePopup({ site, onPick }: { site: MapSite; onPick: (service: MapService) => void }) {
  if (site.services.length === 1) return <ServicePopup service={site.services[0]} />;
  return (
    <div data-testid="map-site-popup" className="flex max-h-(--map-popup-max-height) flex-col gap-3 rounded-lg border border-border bg-white p-4 shadow-md">
      <p className="pr-6 text-sm leading-snug font-semibold">{site.services.length} services at this location</p>
      <Location address={site.services[0].address} distance={site.services[0].distance} />
      <ul className="-mx-1 flex min-h-0 flex-col divide-y divide-border overflow-y-auto border-t border-border">
        {site.services.map((service) => (
          <li key={service.id}>
            <button
              type="button"
              onClick={() => onPick(service)}
              className="flex min-h-11 w-full items-start gap-2 rounded-sm px-1 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:min-h-0"
            >
              <span
                aria-hidden
                className={cn('mt-[6px] size-2 shrink-0 rounded-full', service.tone === 'step' ? 'bg-brand' : 'bg-transparent')}
              />
              <span className="min-w-0 flex-1 break-words">
                {service.name}
                {service.inPlan && <span className="text-muted-foreground"> · in your plan</span>}
              </span>
              <ChevronRight className="mt-[2px] size-4 shrink-0 text-brand" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { ServicePopup };
