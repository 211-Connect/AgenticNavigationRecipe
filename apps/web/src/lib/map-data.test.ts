import { describe, expect, it } from 'vitest';

import type { CarePlan } from '@care-plan/ui-types';

import { boundsOf, mapData } from './map-data';

const resource = (id: string, coords: [number, number] | null, extra = {}) => ({ id, name: id, coords, ...extra });

const plan: CarePlan = {
  focus: 'N-WRK-01',
  dismissed: ['gone'],
  needs: [
    {
      code: 'N-HOU-02', label: 'Keeping My Home', status: 'done',
      candidates: [resource('rent-1', [-122.3, 47.6])],
      resources: [resource('rent-1', [-122.3, 47.6])],
    },
    {
      code: 'N-WRK-01', label: 'Finding a Job', status: 'active',
      candidates: [
        resource('job-1', [-122.33, 47.58]),
        resource('job-2', [-122.33, 47.58]),
        resource('gone', [-122.1, 47.5]),
        resource('nowhere', null),
      ],
      resources: [],
    },
  ],
  place: {
    label: 'King County, WA', region: ['county:53033'], coords: [-121.8, 47.49],
    geometry: { type: 'Polygon', coordinates: [[[-122.5, 47.1], [-121, 47.1], [-121, 47.8], [-122.5, 47.1]]] },
  },
};

describe('the map, from the care plan', () => {
  it('draws the active need dark and the plan light, one circle per address', () => {
    const data = mapData(plan);
    expect(data.stepLabel).toBe('Finding a Job');
    const tones = Object.fromEntries(data.sites.map((s) => [s.services.map((x) => x.id).join('+'), s.tone]));
    expect(tones).toEqual({ 'job-1+job-2': 'step', 'rent-1': 'plan' });
    expect(data.sites.find((s) => s.tone === 'plan')!.services[0].inPlan).toBe(true);
  });

  it('leaves out dismissed services and ones with no location', () => {
    const ids = mapData(plan).sites.flatMap((s) => s.services.map((x) => x.id));
    expect(ids).not.toContain('gone');
    expect(ids).not.toContain('nowhere');
  });

  it("outlines the person's area, and has no person pin for a Region", () => {
    const data = mapData(plan);
    expect(data.area?.name).toBe('King County, WA');
    expect(data.user).toBeNull();
    expect(boundsOf(data.area!.geometry)).toEqual([[-122.5, 47.1], [-121, 47.8]]);
  });

  it('pins a street address', () => {
    const data = mapData({ ...plan, place: { label: '1200 5th Ave', region: [], coords: [-122.33, 47.61] } });
    expect(data.user).toEqual([-122.33, 47.61]);
    expect(data.area).toBeNull();
  });
});
