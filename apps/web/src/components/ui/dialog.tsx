'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
export const DialogClose = DialogPrimitive.Close;

type ContentProps = ComponentProps<typeof DialogPrimitive.Content> & {
  /** `sheet`: from the bottom on a phone, from the right from md up. `modal` is centred. */
  side?: 'modal' | 'sheet';
  hideClose?: boolean;
};

/** Radix brings the focus trap, Escape and screen-reader roles. */
export function DialogContent({ className, children, side = 'modal', hideClose, ...props }: ContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
      <DialogPrimitive.Content
        className={cn(
          'fixed z-50 flex flex-col gap-3 overflow-y-auto bg-white p-4 shadow-lg focus:outline-none md:p-6',
          side === 'modal'
            ? 'top-1/2 left-1/2 max-h-[90dvh] w-[min(34rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg'
            : 'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-2xl border-t border-border pt-12 pb-[max(1rem,env(safe-area-inset-bottom))] md:pt-6 md:inset-x-auto md:inset-y-0 md:right-0 md:max-h-none md:w-[28rem] md:rounded-none md:border-t-0 md:border-l md:pb-6',
          className,
        )}
        {...props}
      >
        {children}
        {!hideClose && (
          <DialogPrimitive.Close
            aria-label="Close"
            className="absolute top-1 right-1 flex size-11 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none md:top-3 md:right-3 md:size-8"
          >
            <X className="size-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
