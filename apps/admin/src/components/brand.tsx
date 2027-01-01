import { cn } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

/** The product's mark, an awning over a shop's door, with its name. */
export function Brand({ nameClassName }: { readonly nameClassName?: string }): JSX.Element {
  const t = useTranslations('admin.shell');
  return (
    <p className="flex items-center gap-2.5">
      <svg aria-hidden viewBox="0 0 28 28" className="size-7 shrink-0">
        <rect width="28" height="28" rx="8" className="fill-accent" />
        <path
          d="M7 11.2 8.6 7h10.8l1.6 4.2a2.35 2.35 0 0 1-4.7.2 2.35 2.35 0 0 1-4.6 0 2.35 2.35 0 0 1-4.7-.2Z"
          className="fill-on-accent"
        />
        <path
          d="M8.6 15.4v4.1c0 .8.7 1.5 1.5 1.5h7.8c.8 0 1.5-.7 1.5-1.5v-4.1"
          className="fill-none stroke-on-accent"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
      <span className={cn('text-base font-semibold tracking-tight', nameClassName)}>
        {t('productName')}
      </span>
    </p>
  );
}
