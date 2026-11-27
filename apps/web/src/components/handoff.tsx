'use client';

import { Check, Copy, Phone, UserRound } from 'lucide-react';
import { useState } from 'react';

import { CornerCard } from '@/components/corner-card';
import { buttonVariants } from '@/components/ui/button';
import { useCarePlan } from '@/lib/care-plan-context';
import { cn } from '@/lib/utils';

/** A session id a person can read out on the phone: the thread's first 8, in two groups. */
export function shortSession(id: string | undefined): string | null {
  const hex = (id ?? '').replace(/[^0-9a-z]/gi, '').toUpperCase();
  return hex.length >= 8 ? `${hex.slice(0, 4)}-${hex.slice(4, 8)}` : null;
}

/**
 * The last resort, after a search had to widen: "still not what you need?" A person at 211
 * can make a plan with them; the session id lets them pick up this conversation instead of
 * starting over. A popup above the message box, closed with its X.
 */
export function Handoff211({ onClose }: { onClose: () => void }) {
  const { sessionId } = useCarePlan();
  const [copied, setCopied] = useState(false);
  const code = shortSession(sessionId);
  return (
    <CornerCard title="Still not what you need?" icon={<UserRound className="size-4" aria-hidden="true" />} testId="handoff-211" onClose={onClose}>
      <p className="-mt-2 pl-12 text-sm text-muted-foreground">
        Call 211 and give them your session ID. A person there can make a plan with you.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <a href="tel:211" className={buttonVariants({ size: 'default' })} data-testid="call-211">
          <Phone className="size-4" aria-hidden="true" />
          Call 211
        </a>
        {code && (
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard?.writeText(code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            title="Copy the session ID"
            className={cn(buttonVariants({ variant: 'outline' }), 'gap-2 font-mono tabular-nums')}
            data-testid="session-id"
          >
            <span className="font-sans text-xs text-muted-foreground">Session ID</span>
            {code}
            {copied ? <Check className="size-3.5 text-brand" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          </button>
        )}
      </div>
    </CornerCard>
  );
}
