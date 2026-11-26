'use client';

import { Check, ExternalLink, MapPin, Phone, Plus, X } from 'lucide-react';
import { useState } from 'react';

import type { Resource } from '@care-plan/ui-types';

import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ageRange } from '@/lib/plan';

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;

type CardProps = {
  resource: Resource;
  /** Need codes to plain labels, for the "covers" badges. */
  labels: Record<string, string>;
  added: boolean;
  busy?: boolean;
  onAdd: () => void;
  onDismiss: () => void;
};

/** Call is a tel: link and Directions opens a maps link; neither goes through the agent. */
function ContactActions({ resource }: { resource: Resource }) {
  return (
    <>
      {resource.phone && (
        <a href={telHref(resource.phone)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          <Phone className="size-3.5" aria-hidden="true" />
          Call
        </a>
      )}
      {resource.directions_url && (
        <a
          href={resource.directions_url}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          <MapPin className="size-3.5" aria-hidden="true" />
          Directions
        </a>
      )}
    </>
  );
}

export function ResourceCard({ resource, labels, added, busy, onAdd, onDismiss }: CardProps) {
  const [open, setOpen] = useState(false);
  const covers = resource.matched_needs ?? [];
  const age = ageRange(resource);
  const addButton = (
    <Button
      size="sm"
      disabled={busy || added}
      onClick={onAdd}
      data-testid="add-to-plan"
      data-busy={busy ? 'true' : 'false'}
      data-added={added ? 'true' : 'false'}
    >
      {added ? <Check className="size-3.5" aria-hidden="true" /> : <Plus className="size-3.5" aria-hidden="true" />}
      {added ? 'Added' : 'Add to plan'}
    </Button>
  );
  return (
    <Card data-testid="resource-card" data-resource-id={resource.id}>
      <CardContent>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h4 className="text-base leading-snug font-semibold">{resource.name}</h4>
            {resource.organization && <p className="text-sm text-muted-foreground">{resource.organization}</p>}
          </div>
          <button
            type="button"
            aria-label={`Dismiss ${resource.name}`}
            disabled={busy}
            onClick={onDismiss}
            data-testid="dismiss"
            className="rounded-md p-1 text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        {covers.length > 0 && (
          <ul aria-label="Matches your needs" className="flex flex-wrap gap-1.5" data-testid="matched-needs">
            {covers.map((code) => (
              <li key={code}>
                <Badge className="gap-1 border-brand/30 bg-brand/5 text-brand">
                  <Check className="size-3" aria-hidden="true" />
                  {labels[code] ?? code}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <dl className="flex flex-col gap-0.5 text-sm">
          {resource.distance_miles != null && (
            <div className="flex gap-1">
              <dt className="sr-only">Distance</dt>
              <dd>{resource.distance_miles} miles away</dd>
            </div>
          )}
          {resource.schedule && (
            <div className="flex gap-1">
              <dt className="text-muted-foreground">Hours:</dt>
              <dd>{resource.schedule}</dd>
            </div>
          )}
          {resource.phone && (
            <div className="flex gap-1">
              <dt className="text-muted-foreground">Phone:</dt>
              <dd>{resource.phone}</dd>
            </div>
          )}
        </dl>
        <div className="flex flex-wrap gap-2 pt-1">
          {addButton}
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            Details
          </Button>
          <ContactActions resource={resource} />
        </div>
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent side="sheet" data-testid="resource-details">
          <DialogTitle className="pr-8 text-lg font-semibold">{resource.name}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {resource.organization ?? 'Service details'}
          </DialogDescription>
          {resource.description && <p className="text-sm whitespace-pre-line">{resource.description}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
            {resource.phone && (<><dt className="text-muted-foreground">Phone</dt><dd>{resource.phone}</dd></>)}
            {resource.website && (
              <>
                <dt className="text-muted-foreground">Website</dt>
                <dd className="truncate">
                  <a href={resource.website} target="_blank" rel="noreferrer" className="text-brand underline">
                    {resource.website}
                  </a>
                </dd>
              </>
            )}
            {resource.email && (
              <>
                <dt className="text-muted-foreground">Email</dt>
                <dd><a href={`mailto:${resource.email}`} className="text-brand underline">{resource.email}</a></dd>
              </>
            )}
            {resource.address && (<><dt className="text-muted-foreground">Address</dt><dd>{resource.address}</dd></>)}
            {resource.schedule && (<><dt className="text-muted-foreground">Schedule</dt><dd>{resource.schedule}</dd></>)}
            {age && (<><dt className="text-muted-foreground">Ages</dt><dd>{age}</dd></>)}
            {resource.attribution && (<><dt className="text-muted-foreground">Source</dt><dd>{resource.attribution}</dd></>)}
          </dl>
          <div className="flex flex-wrap gap-2 pt-2">
            {addButton}
            <ContactActions resource={resource} />
            {resource.website && (
              <a
                href={resource.website}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                Website
              </a>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                onDismiss();
              }}
            >
              Dismiss
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
