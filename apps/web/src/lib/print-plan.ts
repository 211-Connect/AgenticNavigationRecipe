import type { CarePlan } from '@care-plan/ui-types';

import { URGENCY_LABELS, splitNeeds } from '@/lib/plan';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The plan as a page to print, or to save as a PDF from the print dialog. A plain page in
 * a new window: no library, and the person's browser makes the PDF.
 */
export function printPlan(plan: CarePlan | undefined, said: string[] = [], session?: string | null) {
  const { own } = splitNeeds(plan);
  const sections = own
    .filter((need) => (need.resources ?? []).length > 0)
    .map((need) => {
      const items = (need.resources ?? [])
        .map((r) => {
          const lines = [r.organization, r.address, r.phone, r.schedule && `Hours: ${r.schedule}`, r.virtual ? 'Virtual' : null]
            .filter(Boolean)
            .map((l) => `<div class="line">${esc(String(l))}</div>`)
            .join('');
          return `<li><div class="name">${esc(r.name)}</div>${lines}</li>`;
        })
        .join('');
      return `<section><h2>${esc(need.label)}${need.urgency && need.urgency !== 'U-X' ? ` <span>${esc(URGENCY_LABELS[need.urgency])}</span>` : ''}</h2><ul>${items}</ul></section>`;
    })
    .join('');
  const ask = said.length
    ? `<section><h2>The ask</h2>${said.map((s, i) => `<p class="${i ? 'more' : 'quote'}">${i ? '' : '“'}${esc(s)}${i ? '' : '”'}</p>`).join('')}</section>
       <h2 class="services">Services</h2>`
    : '';
  const page = `<!doctype html><html><head><meta charset="utf-8"><title>Care plan</title><style>
    body{font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;margin:40px;max-width:680px}
    h1{font-size:22px;margin:0 0 4px} .date{color:#64748b;margin-bottom:24px}
    h2{font-size:15px;margin:24px 0 8px} h2 span{font-weight:400;color:#64748b;font-size:13px;margin-left:6px}
    ul{list-style:none;padding:0;margin:0} li{padding:10px 0;border-top:1px solid #e2e8f0}
    .quote{font-size:16px;font-weight:500;margin:0 0 6px} .more{color:#334155;margin:2px 0}
    .sune li{padding:4px 0;border:0;color:#334155;font-variant-numeric:tabular-nums} .services{margin-top:28px;font-size:17px}
    .handoff{margin-top:28px;padding:12px 14px;border:1px solid #e2e8f0;border-radius:10px}
    .name{font-weight:600} .line{color:#334155} footer{margin-top:32px;color:#64748b;font-size:12px}
  </style></head><body><h1>Care plan</h1><div class="date">${esc(new Date().toLocaleDateString())}</div>${ask}${sections}
  ${session ? `<p class="handoff">You can always call 211 and give them this session ID (<b>${esc(session)}</b>) to skip the line and get follow-up help with securing this.</p>` : ''}
  <footer>These are referrals, not eligibility decisions. Call first to confirm.</footer></body></html>`;
  const win = window.open('', '_blank', 'noopener=no,width=760,height=900');
  if (!win) return;
  win.document.open();
  win.document.write(page);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 250);
}
