'use client';

import { Check, Copy, Phone, UserRound, X } from 'lucide-react';
import { useState } from 'react';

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
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby="handoff-title"
      data-testid="handoff-211"
      className="toast glass fixed inset-x-4 bottom-24 z-30 mx-auto flex max-w-md flex-col gap-3 rounded-2xl p-4 pr-12 shadow-[0_20px_50px_-20px_rgb(30_58_110/0.45)] md:right-6 md:left-auto md:mx-0"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute top-2 right-2 flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-white/70 focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:size-8"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
          <UserRound className="size-4" aria-hidden="true" />
        </span>
        <div className="flex flex-col gap-0.5">
          <h3 id="handoff-title" className="text-base font-semibold">Still not what you need?</h3>
          <p className="text-sm text-muted-foreground">
            Call 211 and give them your session ID. A person there can make a plan with you.
          </p>
        </div>
      </div>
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
    </section>
  );
}
