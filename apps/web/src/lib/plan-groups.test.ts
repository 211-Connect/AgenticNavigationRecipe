import { describe, expect, it } from 'vitest';

import type { PlanNeed } from '@care-plan/ui-types';

import { groupsOf, placeOf } from './plan';

const loc = (id: string, key: string | null, extra = {}) => ({ id, name: id, service_key: key, ...extra });

describe('a service at several locations is one row', () => {
  const need: PlanNeed = {
    code: 'N-FOD-02', label: 'WIC',
    candidates: [
      loc('olympia', 'wic|health', { address: '20 Example Ave, Olympia, WA 98501' }),
      loc('seattle', 'wic|health', { address: '24 Example Ave, Seattle, WA 98101' }),
      loc('tribal', 'tribal|wic'),
    ],
    shown: ['olympia', 'tribal'],
  };

  it('groups the locations under the service, ranked by the list', () => {
    const groups = groupsOf(need);
    expect(groups.map((g) => [g.rank, g.chosen.id, g.locations.map((l) => l.id)])).toEqual([
      [1, 'olympia', ['olympia', 'seattle']],
      [2, 'tribal', ['tribal']],
    ]);
  });

  it('shows the location the person picked, else the closest', () => {
    expect(groupsOf({ ...need, picked: { 'wic|health': 'seattle' } })[0]).toMatchObject({ picked: true, chosen: { id: 'seattle' } });
    const near = { ...need, candidates: need.candidates!.map((c) => ({ ...c, distance_miles: c.id === 'seattle' ? 2 : 40 })) };
    expect(groupsOf(near)[0]).toMatchObject({ picked: false, chosen: { id: 'seattle' } });
  });

  it('names a location by its city', () => {
    expect(placeOf(need.candidates![1])).toBe('Seattle');
  });
});

describe('two groups after a widened search', () => {
  it('lists the exact matches, then the nearby help, and marks which group each is in', () => {
    const need: PlanNeed = {
      code: 'N-TRN-04', label: 'Help Moving My Things',
      candidates: [{ id: 'far', name: 'Movers' }, { id: 'near', name: 'Neighbors in Need' }, { id: 'other', name: 'Other' }],
      shown: ['far'], nearby: ['near'], lead: 'nearby',
    };
    const groups = groupsOf(need);
    expect(groups.map((g) => [g.chosen.id, g.section])).toEqual([['far', 'exact'], ['near', 'nearby']]);
  });
});
