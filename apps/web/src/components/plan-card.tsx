import { isCurrencyCode, money } from '@sb/core';
import type { Formatters } from '@sb/i18n';
import type { JSX } from 'react';

import type { SiteApi } from '../api.ts';
import type { Translator } from '../i18n.ts';

type Plan = Awaited<ReturnType<SiteApi['listPublicPlans']>>['plans'][number];

const FEATURES = [
  ['domain', 'domains.custom'],
  ['automaticDiscounts', 'discounts.automatic'],
  ['recovery', 'checkout.abandoned_recovery'],
  ['reports', 'analytics.reports'],
  ['noBadge', 'branding.remove_badge'],
] as const;

const GIGABYTE = 1024 ** 3;

function limitsOf({ entitlements }: Plan, t: Translator): readonly string[] {
  const products = entitlements['products.max'];
  const staff = entitlements['staff.max'];
  const storage = entitlements['storage.max_bytes'];
  return [
    products === null
      ? t('pricing.limits.productsUnlimited')
      : t('pricing.limits.products', { count: products }),
    staff === null
      ? t('pricing.limits.staffUnlimited')
      : t('pricing.limits.staff', { count: staff }),
    storage === null
      ? t('pricing.limits.storageUnlimited')
      : t('pricing.limits.storage', { gigabytes: Math.round(storage / GIGABYTE) }),
  ];
}

const priceOf = (format: Formatters, amount: number, currency: string): string =>
  isCurrencyCode(currency) ? format.price(money(amount, currency)) : '';

export function PlanCard({
  plan,
  t,
  format,
  signUp,
}: {
  readonly plan: Plan;
  readonly t: Translator;
  readonly format: Formatters;
  readonly signUp: string;
}): JSX.Element {
  return (
    <li>
      <h2>{plan.name}</h2>
      <p className="price">
        {t('pricing.perMonth', { amount: priceOf(format, plan.priceMonthly, plan.currency) })}
      </p>
      <p className="note">
        {t('pricing.perYear', { amount: priceOf(format, plan.priceAnnual, plan.currency) })}
      </p>
      <ul className="ticks" aria-label={t('pricing.includes', { plan: plan.name })}>
        {limitsOf(plan, t).map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
        {FEATURES.map(([name, entitlement]) => {
          const feature = t(`pricing.features.${name}`);
          return plan.entitlements[entitlement] ? (
            <li key={name}>{feature}</li>
          ) : (
            <li key={name} className="without">
              {t('pricing.notIncluded', { feature })}
            </li>
          );
        })}
      </ul>
      <p>
        <a
          className="button"
          href={signUp}
          aria-label={t('pricing.startWith', { plan: plan.name })}
        >
          {t('pricing.start')}
        </a>
      </p>
    </li>
  );
}
