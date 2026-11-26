import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-1 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-brand text-brand-foreground hover:opacity-90',
        outline: 'border border-white/80 bg-white/70 shadow-[0_1px_2px_rgb(15_23_42/0.06)] hover:bg-white',
        ghost: 'hover:bg-white/70',
        link: 'underline underline-offset-2',
      },
      // Phone first: every size is a 44px tap target. From md up they tighten for a pointer.
      size: {
        default: 'min-h-11 px-4 md:min-h-9 md:px-3',
        sm: 'min-h-11 px-3 md:min-h-8 md:px-2.5 md:text-xs',
        lg: 'min-h-11 px-4',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { buttonVariants };
