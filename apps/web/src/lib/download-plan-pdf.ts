import type { CarePlan } from '@care-plan/ui-types';
import { createElement } from 'react';

/**
 * Make the care plan PDF in the browser and save it. The renderer and the document load on
 * the first tap, so they cost the page nothing until then.
 */
export async function downloadPlanPdf(plan: CarePlan | undefined, said: string[] = [], session?: string | null) {
  const [{ pdf }, { PlanDocument }] = await Promise.all([import('@react-pdf/renderer'), import('./plan-pdf')]);
  // `pdf()` takes a <Document> element; PlanDocument renders one.
  const element = createElement(PlanDocument, { plan, said, session }) as unknown as Parameters<typeof pdf>[0];
  const blob = await pdf(element).toBlob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `care-plan-${new Date().toISOString().slice(0, 10)}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
