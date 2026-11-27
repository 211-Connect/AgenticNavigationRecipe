import type { Resource } from '@care-plan/ui-types';
import { describe, expect, it } from 'vitest';

import { detailsOf, hoursLines, phoneText, plain, shortDate, telHref } from './details';

const base: Resource = {
  id: 'svc-1',
  name: 'Food Bank',
  organization: 'Example Center',
  phone: '(555) 010-0100',
  schedule: 'Mon 9-5;Tue 9-5',
  address: '1 Main St, Olympia, WA 98501',
  description: 'From the search.',
} as Resource;

describe('details', () => {
  it('reads record text as plain lines: no markup survives', () => {
    expect(plain('Walk in.<br>Call first<script>alert(1)</script>')).toBe('Walk in.\nCall firstalert(1)');
    expect(plain('Tu 1-4pm \\nOffice: M-F')).toBe('Tu 1-4pm\nOffice: M-F');
    expect(hoursLines('Monday 11am-4pm;Tuesday 11am-6pm')).toEqual(['Monday 11am-4pm', 'Tuesday 11am-6pm']);
    expect(shortDate('2026-09-01T00:00:00')).toBe('Sep 1, 2026');
  });

  it('dials an extension after a pause, never as part of the number', () => {
    // Seen live: a record's "(509) 324-1995;ext=300" dialled 5093241995300.
    expect(telHref('(509) 324-1995;ext=300')).toBe('tel:5093241995,300');
    expect(telHref('(509) 324-1995 ext. 300')).toBe('tel:5093241995,300');
    expect(telHref('1-800-555-0100 x12')).toBe('tel:18005550100,12');
    expect(telHref('(555) 010-0100')).toBe('tel:5550100100');
    expect(phoneText('(509) 324-1995;ext=300')).toBe('(509) 324-1995 ext. 300');
    expect(phoneText('(555) 010-0100')).toBe('(555) 010-0100');
    // Seen live: the "extension" is a second phone number. Dial the first; show both.
    expect(telHref('(800) 459-0421;ext=509-568-3700')).toBe('tel:8004590421');
    expect(phoneText('(800) 459-0421;ext=509-568-3700')).toBe('(800) 459-0421 or 509-568-3700');
  });

  it('falls back to what the search sent when the record was not fetched', () => {
    const d = detailsOf(base);
    expect(d.full).toBe(false);
    expect(d.description).toBe('From the search.');
    expect(d.hours).toBe('Mon 9-5;Tue 9-5');
    expect(d.phones).toEqual([{ number: '(555) 010-0100', type: 'voice' }]);
  });

  it('prefers the full record, and keeps what it leaves out', () => {
    const d = detailsOf({ ...base, details: { description: 'From the record.', eligibility: 'Anyone.', phones: [] } } as Resource);
    expect(d.full).toBe(true);
    expect(d.description).toBe('From the record.');
    expect(d.eligibility).toBe('Anyone.');
    expect(d.phones[0].number).toBe('(555) 010-0100');
  });
});
