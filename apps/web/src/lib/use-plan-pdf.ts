'use client';

import { useState } from 'react';

import { shortSession } from '@/components/handoff';
import { downloadPlanPdf } from '@/lib/download-plan-pdf';
import { useCarePlan } from '@/lib/use-care-plan';
import { linesOf } from '@/lib/story';

/** The person's words, the plan and the session id, for every way the plan is shared. */
export function usePlanShare() {
  const { plan, messages, sessionId } = useCarePlan();
  const session = shortSession(sessionId);
  const said = linesOf(messages).filter((l) => l.role === 'user').map((l) => l.text);
  return { plan, said, session };
}

/** Make the plan's PDF in the browser: `make` starts it, `making` is true until it is saved. */
export function usePlanPdf() {
  const { plan, said, session } = usePlanShare();
  const [making, setMaking] = useState(false);
  const make = async () => {
    setMaking(true);
    try {
      await downloadPlanPdf(plan, said, session);
    } finally {
      setMaking(false);
    }
  };
  return { make, making };
}
