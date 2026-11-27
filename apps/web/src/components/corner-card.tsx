'use client';

import { X } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * The one corner slot: a card above the message box (bottom right from md up) that blocks
 * nothing and closes with its X. The 211 handoff and the refining questions both use it, one
 * at a time.
 */
export function CornerCard({
  title,
  icon,
  testId,
  onClose,
  children,
}: {
  title: string;
  icon: ReactNode;
  testId: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = `${testId}-title`;
  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid={testId}
      className="toast glass fixed inset-x-4 bottom-24 z-30 mx-auto flex max-h-[70dvh] max-w-md flex-col gap-3 overflow-y-auto rounded-2xl p-4 pr-12 shadow-[0_20px_50px_-20px_rgb(30_58_110/0.45)] md:right-6 md:left-auto md:mx-0"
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
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">{icon}</span>
        <h3 id={titleId} className="self-center text-base font-semibold">
          {title}
        </h3>
      </div>
      {children}
    </section>
  );
}
