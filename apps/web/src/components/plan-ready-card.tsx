'use client';

import type { ShowFollowupsArgs } from '@care-plan/ui-types';
import { ClipboardCheck, FileDown } from 'lucide-react';

import { CornerCard } from '@/components/corner-card';
import { Button } from '@/components/ui/button';
import type { DrawnCard } from '@/lib/story';
import { usePlanPdf } from '@/lib/use-plan-pdf';
import { FollowUpResults } from '@/openui/followups';

/**
 * Every need is covered: the agent closed the plan. Instead of just ending, the corner offers
 * the PDF and, when the agent wrote them, questions about longer-term help to look at next
 * ("many people with mobility and age issues also benefit from…"). A yes adds that need.
 */
export function PlanReadyCard({ explore, onClose }: { explore?: DrawnCard; onClose: () => void }) {
  const pdf = usePlanPdf();
  return (
    <CornerCard
      title="Your care plan is ready."
      icon={<ClipboardCheck className="size-4" aria-hidden="true" />}
      testId="plan-ready"
      onClose={onClose}
    >
      <div className="flex flex-wrap items-center gap-2 pl-12">
        <p className="text-sm text-muted-foreground">Keep it as a PDF to print or share.</p>
        <Button size="sm" data-testid="plan-ready-pdf" disabled={pdf.making} onClick={pdf.make}>
          <FileDown className="size-3.5" aria-hidden="true" />
          {pdf.making ? 'Making PDF…' : 'Make my PDF'}
        </Button>
      </div>
      {explore && <FollowUpResults callId={explore.id} args={explore.args as Partial<ShowFollowupsArgs>} />}
    </CornerCard>
  );
}
