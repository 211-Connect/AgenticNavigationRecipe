import { describe, expect, it } from 'vitest';

import type { PlanNeed, Resource } from '@care-plan/ui-types';

import { factsOf, reasonsOf, searchOf } from './why';

const home: PlanNeed = { code: 'N-HOU-02', label: 'Keeping My Home', urgency: 'U-3' };
const job: PlanNeed = { code: 'N-WRK-01', label: 'Finding a Job' };

describe('reasonsOf', () => {
  it('puts the active need first, then the other needs it covers, then distance', () => {
    const r: Resource = { id: 'a', name: 'A', matched_needs: ['N-WRK-01', 'N-HOU-02'], distance_miles: 2.1 };
    expect(reasonsOf(r, home, [home, job]).map((x) => [x.kind, x.label])).toEqual([
      ['need', 'Keeping My Home'],
      ['also', 'Finding a Job'],
      ['distance', '2.1 mi'],
    ]);
  });

  it('says virtual instead of a distance, and gives an age range', () => {
    const r: Resource = { id: 'b', name: 'B', virtual: true, distance_miles: 3, minimum_age: 60 };
    expect(reasonsOf(r, home, [home]).map((x) => x.label)).toEqual(['Virtual', 'Ages 60+']);
  });

  it('says whether a service with no pin serves the area, once code checked its outline', () => {
    const inside: Resource = { id: 'd', name: 'D', virtual: true, serves_area: true };
    const outside: Resource = { id: 'e', name: 'E', virtual: true, serves_area: false };
    expect(reasonsOf(inside, home, [home]).map((x) => x.label)).toEqual(['Virtual', 'Serves your area']);
    expect(reasonsOf(outside, home, [home]).map((x) => x.label)).toEqual(['Virtual', 'Outside your area']);
  });

  it('claims nothing V2 did not send', () => {
    expect(reasonsOf({ id: 'c', name: 'C' }, home, [home])).toEqual([]);
  });
});

describe('searchOf', () => {
  it('reads the latest search call for the need', () => {
    const calls = [
      { purpose: 'search' as const, needs: ['N-HOU-02'], url: 'old', total: 1 },
      { purpose: 'emergency_check' as const, url: 'triage' },
      { purpose: 'search' as const, needs: ['N-HOU-02'], url: 'new', total: 12, weak_match: true },
    ];
    const facts = searchOf({ ...home, query: 'rent help' }, { place: { label: 'King County, WA' } }, calls);
    expect(facts).toMatchObject({ query: 'rent help', urgencyLabel: 'Ongoing', place: 'King County, WA', total: 12, weak: true, url: 'new' });
  });
});

describe('factsOf', () => {
  it('leads with a notice, then keeps three facts, each cut to one line', () => {
    const r: Resource = {
      id: 'f',
      name: 'F',
      matched_needs: ['N-HOU-02', 'N-WRK-01'],
      serves_area: false,
      minimum_age: 18,
      details: { alert: 'Waitlist closed<br>until May', hours: 'Mon 9-5; Tue 9-5', fees: 'Free\nDonations welcome' },
    };
    expect(factsOf(r, home, [home, job]).map((x) => [x.kind, x.label])).toEqual([
      ['alert', 'Notice'],
      ['outside', 'Outside your area'],
      ['also', 'Also: Finding a Job'],
      ['hours', 'Mon 9-5 +1'],
    ]);
  });

  it('falls back to the search hours, and says nothing it was not sent', () => {
    const r: Resource = { id: 'g', name: 'G', schedule: 'Mon-Fri 9:00 am - 5:00 pm', matched_needs: ['N-HOU-02'] };
    expect(factsOf(r, home, [home]).map((x) => x.label)).toEqual(['Mon-Fri 9:00 am - 5:00 pm']);
  });
});
