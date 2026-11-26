import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { CarePlan, Resource } from '@care-plan/ui-types';

import { ageRange, isAdded, needLabels, planAsText, splitNeeds, urgencyTone } from './plan';

const resource: Resource = {
  id: 'r1',
  name: 'Emergency Rent Assistance',
  organization: 'Example Community Action',
  phone: '(555) 010-004',
  address: '104 Example Ave, Seattle, WA 98101',
  schedule: 'Mon-Fri 9:00 am - 5:00 pm',
  matched_needs: ['N-HOU-02'],
};

const plan: CarePlan = {
  needs: [
    { code: 'N-HOU-02', label: 'Keeping My Home', urgency: 'U-1', origin: 'model', resources: [resource] },
    { code: 'N-WRK-01', label: 'Finding a Job', urgency: 'U-3', origin: 'answer', resources: [] },
    { code: 'N-FOD-02', label: 'Food Stamps and WIC', origin: 'v2_inferred' },
    { code: 'N-X', label: 'Not yet known', origin: 'v2_inferred' },
  ],
  case_notes: [{ text: 'Out of work for months' }],
};

describe('the care plan helpers', () => {
  it('keeps the needs the person owns apart from what V2 guessed', () => {
    const { own, guessed } = splitNeeds(plan);
    expect(own.map((n) => n.code)).toEqual(['N-HOU-02', 'N-WRK-01']);
    expect(guessed.map((n) => n.code)).toEqual(['N-FOD-02']);
  });

  it('knows what is added under which need', () => {
    expect(isAdded(plan, 'N-HOU-02', 'r1')).toBe(true);
    expect(isAdded(plan, 'N-WRK-01', 'r1')).toBe(false);
    expect(needLabels(plan)['N-WRK-01']).toBe('Finding a Job');
  });

  it('copies the plan as text without the case notes', () => {
    const text = planAsText(plan);
    expect(text).toContain('Keeping My Home - Today');
    expect(text).toContain('  - Emergency Rent Assistance (Example Community Action)');
    expect(text).toContain('    Phone: (555) 010-004');
    expect(text).toContain('Finding a Job - Ongoing\n  (no service added yet)');
    expect(text).toContain('referrals, not eligibility decisions');
    expect(text).not.toContain('Out of work for months');
    expect(text).not.toContain('Food Stamps');
    expect(planAsText(undefined)).toBe('Care plan: nothing added yet.');
  });

  it('colours urgency: red for danger, warm for today', () => {
    expect(urgencyTone('U-0')).toContain('red');
    expect(urgencyTone('U-1')).toContain('orange');
    expect(urgencyTone('U-X')).toContain('muted');
  });

  it('words an age range', () => {
    expect(ageRange({ ...resource, minimum_age: 60 })).toBe('Ages 60 and up');
    expect(ageRange({ ...resource, minimum_age: 13, maximum_age: 17 })).toBe('Ages 13 to 17');
    expect(ageRange(resource)).toBeNull();
  });
});

describe('the generated types', () => {
  it('are not stale (run `make types` if this fails)', () => {
    const dir = path.resolve(__dirname, '../../../../packages/ui-types');
    expect(() => execFileSync('node', ['generate.mjs', '--check'], { cwd: dir, stdio: 'pipe' })).not.toThrow();
  });
});
