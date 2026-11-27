import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { CarePlan, Resource } from '@care-plan/ui-types';

import { planAsText, splitNeeds, urgencyTone } from './plan';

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
});

describe('the generated types', () => {
  it('are not stale (run `make types` if this fails)', () => {
    const dir = path.resolve(__dirname, '../../../../packages/ui-types');
    expect(() => execFileSync('node', ['generate.mjs', '--check'], { cwd: dir, stdio: 'pipe' })).not.toThrow();
  });
});

describe('the shared plan', () => {
  it('keeps the ask and the services, leaves the SUNE reading out, and offers 211 with the session id', () => {
    const plan = {
      needs: [{ code: 'N-FOD-02', label: 'Food Stamps and WIC', origin: 'model' as const,
                resources: [{ id: 'w', name: 'WIC Clinic', phone: '(555) 010-020' }] }],
      characteristics: [{ code: 'E-PREG', label: 'Pregnancy' }],
      stance_direction: { code: 'S-DIR-SEEK', label: 'Seeking help' },
    };
    const text = planAsText(plan, ['Where is the WIC office?'], '5E10-5C9F');
    expect(text).toContain('"Where is the WIC office?"');
    expect(text).toContain('WIC Clinic');
    expect(text).not.toContain('How SUNE read it');
    expect(text).not.toContain('E-PREG');
    expect(text).toContain('You can always call 211 and give them this session ID (5E10-5C9F) to skip the line');
  });
});
