import type { PhoneLine, Resource, ResourceDetails } from '@care-plan/ui-types';

/**
 * A record's text as plain lines. Some 211 records hold a little HTML (`<br>`, `<p>`, `<li>`):
 * breaks become new lines and every other tag goes, so nothing in a record is rendered as markup.
 */
export function plain(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Hours as lines: records join days with ";" or new lines. */
export function hoursLines(text: string | null | undefined): string[] {
  return plain(text)
    .split(/;|\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** "2026-09-01T00:00:00" as "Sep 1, 2026"; anything unreadable as it came. */
export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** Where a number's extension starts: ";ext=300" (RFC 3966, as some records hold it), "ext. 300", "x300". */
const EXTENSION = /\s*(?:;\s*ext\s*=|\bext\.?|\bx)\s*(\d+)\s*$/i;

/** Some records put a whole second number where the extension goes: ";ext=509-568-3700". */
const SECOND_NUMBER = /\s*;\s*ext\s*=\s*([\d()\s.-]*\d{3}[\s.-]?\d{4})\s*$/i;

/** A tel: link. An extension is dialled after a pause (","), never run into the number; a
 * second number in its place is left out (it is shown, and has its own digits). */
export function telHref(phone: string): string {
  const second = phone.match(SECOND_NUMBER);
  if (second) return `tel:${phone.slice(0, second.index).replace(/[^0-9+]/g, '')}`;
  const match = phone.match(EXTENSION);
  const main = (match ? phone.slice(0, match.index) : phone).replace(/[^0-9+]/g, '');
  return `tel:${main}${match ? `,${match[1]}` : ''}`;
}

/** A number as a person reads it: "(509) 324-1995 ext. 300". */
export function phoneText(phone: string): string {
  const second = phone.match(SECOND_NUMBER);
  if (second) return `${phone.slice(0, second.index).trim()} or ${second[1].trim()}`;
  const match = phone.match(EXTENSION);
  return match ? `${phone.slice(0, match.index).trim()} ext. ${match[1]}` : phone;
}

const PHONE_TYPES: Record<string, string> = { voice: 'Phone', fax: 'Fax', text: 'Text', sms: 'Text', tty: 'TTY', hotline: 'Hotline' };
export const phoneLabel = (type: string | null | undefined) => PHONE_TYPES[(type ?? 'voice').toLowerCase()] ?? 'Phone';

/**
 * What a details view shows for one service: the full record when it was fetched, and what the
 * search sent for everything the record leaves out (or all of it, when the fetch failed).
 */
export function detailsOf(resource: Resource): ResourceDetails & { full: boolean; phones: PhoneLine[] } {
  const d = resource.details;
  const phones: PhoneLine[] = d?.phones?.length ? d.phones : resource.phone ? [{ number: resource.phone, type: 'voice' }] : [];
  return {
    ...(d ?? {}),
    full: Boolean(d),
    description: d?.description ?? resource.description ?? null,
    hours: d?.hours ?? resource.schedule ?? null,
    phones,
    email: d?.email ?? resource.email ?? null,
    website: d?.website ?? resource.website ?? null,
    address: resource.virtual ? null : (d?.address ?? resource.address ?? null),
    location_name: d?.location_name ?? resource.location_name ?? null,
    organization_name: d?.organization_name ?? resource.organization ?? null,
    attribution: d?.attribution ?? resource.attribution ?? null,
  };
}
