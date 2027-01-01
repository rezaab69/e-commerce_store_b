import { Badge, type BadgeTone, cn } from '@sb/ui';
import { createFormatters, type Formatters } from '@sb/i18n';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

/** Dates in the staff member's own time zone. */
export const formatters: Formatters = createFormatters({
  locale: 'en',
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});

const NOTHING = '—';

export function Moment({ at }: { readonly at: string | null }): JSX.Element {
  return at === null ? (
    <>{NOTHING}</>
  ) : (
    <time dateTime={at}>{formatters.dateTime(new Date(at))}</time>
  );
}

/** What is known of something, name by name. */
export function Facts({
  facts,
}: {
  readonly facts: readonly (readonly [string, ReactNode])[];
}): JSX.Element {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {facts.map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="text-sm text-fg-muted">{name}</dt>
          <dd className="wrap-anywhere">{value ?? NOTHING}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A part of a page with its heading, and what can be done with it. */
export function Panel({
  title,
  actions,
  children,
  className,
}: {
  readonly title: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}): JSX.Element {
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
      {children}
    </section>
  );
}

const TONES: Readonly<Record<string, BadgeTone>> = {
  active: 'success',
  available: 'success',
  paid: 'success',
  public: 'success',
  released: 'success',
  verified: 'success',
  trial: 'accent',
  trialing: 'accent',
  open: 'warning',
  reviewing: 'warning',
  past_due: 'warning',
  suspended: 'danger',
  closed: 'danger',
  canceled: 'danger',
  failed: 'danger',
};

/** A state in the words of the data, which staff and the audit log share. */
export function State({ value }: { readonly value: string }): JSX.Element {
  return <Badge tone={TONES[value] ?? 'neutral'}>{value.replaceAll('_', ' ')}</Badge>;
}

/** Yes or no. */
export function YesNo({ value }: { readonly value: boolean }): JSX.Element {
  const t = useTranslations('words');
  return <>{t(value ? 'yes' : 'no')}</>;
}
