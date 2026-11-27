// @vitest-environment node
import type { CarePlan } from '@care-plan/ui-types';
import { renderToBuffer } from '@react-pdf/renderer';
import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import { PlanDocument } from './plan-pdf';

const plan = {
  needs: [
    {
      code: 'N-FOD-01',
      label: 'Food',
      urgency: 'U-1',
      origin: 'model',
      resources: [
        {
          id: 'svc-1',
          name: 'Food Bank offered at Example Center',
          organization: 'Example Center',
          phone: '(555) 010-0100',
          directions_url: 'https://www.google.com/maps/dir/?api=1&destination=47,-122',
          details: {
            service_name: 'Food Bank',
            alert: 'Closed on Thanksgiving.',
            description: 'Free groceries for anyone in need.',
            hours: 'Tu 1-4pm;W 2-6pm',
            eligibility: 'Anyone.',
            application_process: 'Walk in.',
            required_documents: ['Photo ID'],
            phones: [{ number: '(555) 010-0100', type: 'voice' }],
            address: '1 Main St, Olympia, WA 98501',
            website: 'https://example.org/food',
            attribution: 'Washington 211',
            last_assured: '2026-09-01T00:00:00',
            page_url: 'https://211.example/search/sal-1',
          },
        },
        { id: 'svc-2', name: 'Meals on Wheels', phone: '(555) 010-0200', virtual: true },
      ],
    },
    { code: 'N-HOU-02', label: 'Keeping My Home', urgency: 'U-3', origin: 'model', resources: [] },
  ],
} as unknown as CarePlan;

describe('the care plan PDF', () => {
  it('renders the plan, with and without full records', async () => {
    const pdf = await renderToBuffer(<PlanDocument plan={plan} said={['I need food today']} session="AB12-CD34" />);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
    // PDF_OUT=/some/file.pdf pnpm test plan-pdf: keep a copy to look at.
    if (process.env.PDF_OUT) await writeFile(process.env.PDF_OUT, pdf);
  });

  it('renders an empty plan', async () => {
    const pdf = await renderToBuffer(<PlanDocument plan={undefined} />);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
