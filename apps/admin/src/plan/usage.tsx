// How much of its plan a store uses (P7.1.3; BIL-006): the meters of Settings → Plan, and the
// notice shown where something is added, before the limit refuses it (UX §5 "Plan limits").
import type { MeteredLimit, UsageLevel } from '@sb/contracts';
import { Badge, type BadgeTone, Banner, Button, cn } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type JSX, useId } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, type Answer, type MeStore, usageQuery } from '../api.ts';
import { can } from '../shell/navigation.ts';
import { fileSizeOf } from './file-size.ts';

type Meter = Answer<'getUsage'>['meters'][number];

const LIMIT_KEYS = {
  'products.max': 'products',
  'storage.max_bytes': 'storage',
  'staff.max': 'staff',
  'themes.max_instances': 'themes',
  'stores.max': 'stores',
} as const satisfies Readonly<Record<MeteredLimit, string>>;

const LEVEL_TONES: Readonly<Record<Exclude<UsageLevel, 'ok'>, BadgeTone>> = {
  near: 'warning',
  reached: 'danger',
  over: 'danger',
};

const BAR_COLORS: Readonly<Record<UsageLevel, string>> = {
  ok: 'bg-accent',
  near: 'bg-warning',
  reached: 'bg-danger',
  over: 'bg-danger',
};

/** The message key of a limit's name; `null` for one this page does not know. */
export function limitOf(key: string): (typeof LIMIT_KEYS)[MeteredLimit] | null {
  return Object.hasOwn(LIMIT_KEYS, key) ? LIMIT_KEYS[key as MeteredLimit] : null;
}

/** An amount of a limit as people read it: `10,000`, or `10 GB`. */
export function limitText(key: MeteredLimit, value: number, locale: string): string {
  return key === 'storage.max_bytes'
    ? fileSizeOf(value, locale)
    : new Intl.NumberFormat(locale).format(value);
}

/** `37 of 50`, or `1.2 GB of 10 GB`; without the limit when there is none. */
function useAmounts(): (meter: Meter) => string {
  const t = useTranslations('admin.plan.usage');
  const locale = useLocale();
  return ({ entitlement, used, limit }) => {
    const format = (value: number): string => limitText(entitlement, value, locale);
    return limit === null
      ? t('unlimited', { used: format(used) })
      : t('ofLimit', { used: format(used), limit: format(limit) });
  };
}

/** One limit: what is used, how full it is, and a word for it, not the color alone. */
function UsageMeterRow({ meter }: { readonly meter: Meter }): JSX.Element {
  const t = useTranslations('admin.plan.usage');
  const amounts = useAmounts();
  const id = useId();
  const { entitlement, used, limit, level } = meter;
  const share = limit === null ? 0 : limit === 0 ? (used === 0 ? 0 : 1) : Math.min(used / limit, 1);
  return (
    <li className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={id} className="font-medium">
          {t(`limits.${LIMIT_KEYS[entitlement]}`)}
        </span>
        <span className="flex items-center gap-2 text-sm text-fg-muted">
          {amounts(meter)}
          {level === 'ok' ? null : <Badge tone={LEVEL_TONES[level]}>{t(`levels.${level}`)}</Badge>}
        </span>
      </div>
      {limit === null ? null : (
        <div
          role="meter"
          aria-labelledby={id}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={Math.min(used, limit)}
          aria-valuetext={amounts(meter)}
          className="h-2 overflow-hidden rounded-full bg-surface-sunken"
        >
          <div
            className={cn('h-full rounded-full', BAR_COLORS[level])}
            style={{ inlineSize: `${String(Math.round(share * 100))}%` }}
          />
        </div>
      )}
    </li>
  );
}

export function UsageMeters({ meters }: { readonly meters: readonly Meter[] }): JSX.Element {
  return (
    <ul className="flex flex-col gap-6">
      {meters.map((meter) => (
        <UsageMeterRow key={meter.entitlement} meter={meter} />
      ))}
    </ul>
  );
}

/** The way to a larger plan, from wherever one is needed. */
export function PlanLink({ store }: { readonly store: MeStore }): JSX.Element | null {
  const t = useTranslations('admin.plan.usage');
  if (!can(store, 'settings:read')) return null;
  return (
    <Button asChild variant="secondary" size="sm">
      <Link to="/stores/$storeId/settings/plan" params={{ storeId: store.id }}>
        {t('seePlan')}
      </Link>
    </Button>
  );
}

/** Warns where something is added that its limit is near or used up; nothing until then. */
export function LimitNotice({
  api,
  store,
  entitlement,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly entitlement: MeteredLimit;
}): JSX.Element | null {
  const t = useTranslations('admin.plan.usage');
  const amounts = useAmounts();
  const usage = useQuery(usageQuery(api, store.id));
  const meter = usage.data?.meters.find((each) => each.entitlement === entitlement);
  if (meter === undefined || meter.level === 'ok') return null;
  return (
    <Banner
      tone="warning"
      title={t(`notices.${meter.level}`, { limit: t(`limits.${LIMIT_KEYS[entitlement]}`) })}
      description={`${amounts(meter)}. ${t(`consequences.${meter.level}`)}`}
      action={<PlanLink store={store} />}
    />
  );
}
