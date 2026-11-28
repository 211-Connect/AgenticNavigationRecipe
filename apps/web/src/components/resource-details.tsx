'use client';

import type { Resource } from '@care-plan/ui-types';
import {
  Accessibility,
  Bus,
  CalendarCheck,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  Languages,
  Mail,
  MapPin,
  MapPinned,
  MonitorSmartphone,
  Phone,
  TriangleAlert,
  UserRound,
  Users,
  DollarSign,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { detailsOf, hoursLines, phoneLabel, phoneText, plain, shortDate, telHref } from '@/lib/details';
import { placeOf } from '@/lib/plan';
import { cn } from '@/lib/utils';
import { agesOf } from '@/lib/why';

function Section({ title, icon, children, testId }: { title: string; icon: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="flex flex-col gap-2 border-t border-slate-900/[0.06] pt-4" data-testid={testId}>
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span className="flex size-6 items-center justify-center rounded-md bg-brand/10 text-brand">{icon}</span>
        {title}
      </h3>
      <div className="flex flex-col gap-2.5 pl-8 text-sm">{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-0.5 text-xs font-medium text-muted-foreground">{label}</div>
      <div className="leading-relaxed whitespace-pre-line">{children}</div>
    </div>
  );
}

const icon = 'size-3.5 shrink-0';

/** The facts under the title: where it is, whom it serves, what it costs. Each one short. */
function glanceOf(resource: Resource, fees: string): { key: string; icon: ReactNode; label: string; warn?: boolean }[] {
  const out: { key: string; icon: ReactNode; label: string; warn?: boolean }[] = [];
  if (resource.virtual) out.push({ key: 'virtual', icon: <MonitorSmartphone className="size-3" aria-hidden="true" />, label: 'Virtual' });
  else if (resource.address || resource.distance_miles != null) {
    const where = [resource.address ? placeOf(resource) : null, resource.distance_miles != null ? `${resource.distance_miles} mi` : null].filter(Boolean).join(' · ');
    out.push({ key: 'where', icon: <MapPin className="size-3" aria-hidden="true" />, label: where });
  }
  if (resource.serves_area === true) out.push({ key: 'area', icon: <MapPinned className="size-3" aria-hidden="true" />, label: 'Serves your area' });
  if (resource.serves_area === false) out.push({ key: 'area', icon: <MapPinned className="size-3" aria-hidden="true" />, label: 'Outside your area', warn: true });
  const ages = agesOf(resource);
  if (ages) out.push({ key: 'ages', icon: <Users className="size-3" aria-hidden="true" />, label: ages });
  if (fees) out.push({ key: 'fees', icon: <DollarSign className="size-3" aria-hidden="true" />, label: fees });
  return out;
}
const linkClass = 'text-brand underline underline-offset-2 break-all';

/**
 * Everything the 211 record says about one service, laid out like Norse's resource page
 * (/search/:id): the notice, what it is, how to get it, how to reach it, where it is.
 * `children` are the actions (Add to plan, Call, Directions), shown at the foot.
 */
export function ResourceDetailsSheet({
  resource,
  open,
  onOpenChange,
  children,
}: {
  resource: Resource;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children?: ReactNode;
}) {
  const d = detailsOf(resource);
  const hours = hoursLines(d.hours);
  const docs = d.required_documents ?? [];
  const languages = d.languages ?? [];
  const contacts = d.contacts ?? [];
  const categories = d.categories ?? [];
  const assured = shortDate(d.last_assured);
  const subtitle = [d.service_name && !resource.name.startsWith(d.service_name) ? d.service_name : null, d.organization_name]
    .filter(Boolean)
    .join(' · ');
  const howTo = d.application_process || d.eligibility || docs.length > 0 || d.fees || hours.length > 0;
  const glance = glanceOf(resource, plain(d.fees).split('\n')[0]);
  const where = d.address || d.location_name || d.service_area || d.transportation || d.accessibility || resource.virtual;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent side="sheet" data-testid="resource-details" className={cn('gap-4', children != null && 'pb-0 md:pb-0')}>
        <header className="flex flex-col gap-1 pr-8">
          <DialogTitle className="text-xl leading-snug font-semibold tracking-tight">{resource.name}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{subtitle || 'Service details'}</DialogDescription>
          {glance.length > 0 && (
            <ul aria-label="At a glance" className="mt-2 flex flex-wrap gap-1.5" data-testid="details-glance">
              {glance.map((g) => (
                <li
                  key={g.key}
                  title={g.label}
                  className={cn(
                    'inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-xs',
                    g.warn ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-slate-900/[0.05] text-foreground',
                  )}
                >
                  {g.icon}
                  <span className="truncate">{g.label}</span>
                </li>
              ))}
            </ul>
          )}
        </header>

        {d.alert && (
          <p role="note" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="details-alert">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="whitespace-pre-line">{plain(d.alert)}</span>
          </p>
        )}

        {d.description && <p className="text-sm leading-relaxed whitespace-pre-line" data-testid="details-description">{plain(d.description)}</p>}

        {howTo && (
          <Section title="Getting help" icon={<FileText className={icon} aria-hidden="true" />} testId="details-how">
            {hours.length > 0 && (
              <Field label="Hours">
                <span className="flex flex-col">
                  {hours.map((line) => (
                    <span key={line} className="flex items-start gap-1.5">
                      <Clock className="mt-1 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {line}
                    </span>
                  ))}
                </span>
              </Field>
            )}
            {d.application_process && <Field label="How to apply">{plain(d.application_process)}</Field>}
            {d.eligibility && <Field label="Who can get help">{plain(d.eligibility)}</Field>}
            {docs.length > 0 && (
              <Field label="What to bring">
                <ul className="list-disc pl-4">
                  {docs.map((doc) => (<li key={doc}>{plain(doc)}</li>))}
                </ul>
              </Field>
            )}
            {d.fees && (
              <Field label="Fees">
                <span className="inline-flex items-center gap-1.5"><DollarSign className="size-3 text-muted-foreground" aria-hidden="true" />{plain(d.fees)}</span>
              </Field>
            )}
          </Section>
        )}

        {(d.phones.length > 0 || d.email || d.website || d.organization_url || contacts.length > 0) && (
          <Section title="Contact" icon={<Phone className={icon} aria-hidden="true" />} testId="details-contact">
            {d.phones.map((p) => (
              <div key={`${p.type}-${p.number}`} className="flex flex-wrap items-baseline gap-x-2">
                <span className="w-12 text-xs text-muted-foreground">{phoneLabel(p.type)}</span>
                {phoneLabel(p.type) === 'Fax' ? <span>{phoneText(p.number)}</span> : <a href={telHref(p.number)} className={linkClass}>{phoneText(p.number)}</a>}
                {p.description && <span className="text-xs text-muted-foreground">{p.description}</span>}
              </div>
            ))}
            {d.email && (
              <a href={`mailto:${d.email}`} className={`inline-flex items-center gap-1.5 ${linkClass}`}>
                <Mail className="size-3 shrink-0" aria-hidden="true" />{d.email}
              </a>
            )}
            {d.website && (
              <a href={d.website} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 ${linkClass}`}>
                <Globe className="size-3 shrink-0" aria-hidden="true" />{d.website.replace(/^https?:\/\//, '')}
              </a>
            )}
            {d.organization_url && d.organization_url !== d.website && (
              <a href={d.organization_url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 ${linkClass}`}>
                <Globe className="size-3 shrink-0" aria-hidden="true" />{d.organization_url.replace(/^https?:\/\//, '')}
              </a>
            )}
            {contacts.map((c, i) => (
              <div key={`${c.name}-${i}`} className="flex items-start gap-1.5">
                <UserRound className="mt-1 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span>
                  {[c.name, c.title].filter(Boolean).join(', ')}
                  {c.email && <span> · <a href={`mailto:${c.email}`} className={linkClass}>{c.email}</a></span>}
                  {(c.phones ?? []).map((p) => (
                    <span key={p.number}> · <a href={telHref(p.number)} className={linkClass}>{phoneText(p.number)}</a></span>
                  ))}
                </span>
              </div>
            ))}
          </Section>
        )}

        {where && (
          <Section title="Where" icon={<MapPin className={icon} aria-hidden="true" />} testId="details-where">
            {resource.virtual && <p>Online, by phone, or at a private location{resource.location_note ? `: ${resource.location_note}` : ''}.</p>}
            {(d.location_name || d.address) && (
              <p>
                {d.location_name && <span className="block font-medium">{d.location_name}</span>}
                {d.address && <span className="block">{d.address}</span>}
              </p>
            )}
            {d.service_area && <Field label="Serves">{plain(d.service_area)}</Field>}
            {d.transportation && (
              <Field label="Getting there">
                <span className="inline-flex gap-1.5"><Bus className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />{plain(d.transportation)}</span>
              </Field>
            )}
            {d.accessibility && (
              <Field label="Accessibility">
                <span className="inline-flex gap-1.5"><Accessibility className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />{plain(d.accessibility)}</span>
              </Field>
            )}
          </Section>
        )}

        {(languages.length > 0 || d.interpretation_services) && (
          <Section title="Languages" icon={<Languages className={icon} aria-hidden="true" />}>
            {languages.length > 0 && <p>{languages.join(', ')}</p>}
            {d.interpretation_services && <Field label="Interpretation">{plain(d.interpretation_services)}</Field>}
          </Section>
        )}

        {d.organization_description && (
          <Section title={`About ${d.organization_name ?? 'the organization'}`} icon={<UserRound className={icon} aria-hidden="true" />}>
            <p className="whitespace-pre-line text-muted-foreground">{plain(d.organization_description)}</p>
          </Section>
        )}

        {categories.length > 0 && (
          <ul aria-label="Categories" className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <li key={c} className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{c}</li>
            ))}
          </ul>
        )}

        <footer className="mt-auto flex flex-col gap-1 pt-2 text-xs text-muted-foreground">
          {!d.full && <p data-testid="details-partial">The full record could not be loaded, so this is what the search sent.</p>}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {d.attribution && <span>Source: {d.attribution}</span>}
            {assured && (
              <span className="inline-flex items-center gap-1"><CalendarCheck className="size-3" aria-hidden="true" />Last verified {assured}</span>
            )}
            {d.page_url && (
              <a href={d.page_url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'link', size: 'sm', className: 'h-auto px-0 text-xs' })}>
                <ExternalLink className="size-3" aria-hidden="true" />
                Full page on the 211 site
              </a>
            )}
          </p>
        </footer>

        {children && (
          <div
            className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-slate-900/[0.07] bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-6 md:px-6 md:pb-4"
            data-testid="details-actions"
          >
            {children}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
