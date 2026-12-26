// What the server gives the browser's side of tracking (P6-WP5): the product a page is about, and the
// words of the question in the store's language.
import { decimalAmount, isCurrencyCode, money } from '@sb/core';
import type { StorefrontProduct } from '@sb/theme-sdk';
import type { useTranslations } from 'use-intl';

import type { StoreProfile } from '../stores/host.ts';
import type { ConsentTexts } from './consent-dialog.tsx';
import type { ViewedProduct } from './visits.tsx';

export function viewedProduct(product: StorefrontProduct): ViewedProduct {
  const [first] = product.variants;
  const { amount, currency } = first?.price ?? product.price;
  return {
    productId: product.id,
    id: first?.id ?? product.id,
    name: product.title,
    brand: product.vendor ?? undefined,
    price: isCurrencyCode(currency) ? Number(decimalAmount(money(amount, currency))) : undefined,
    currency,
  };
}

const TEXTS = [
  'title',
  'description',
  'acceptAll',
  'refuseAll',
  'choose',
  'save',
  'close',
  'reopen',
  'necessary',
  'necessaryHelp',
  'analytics',
  'analyticsHelp',
  'marketing',
  'marketingHelp',
] as const satisfies readonly Exclude<keyof ConsentTexts, 'policy'>[];

export function consentTexts(
  { policies = [] }: Pick<StoreProfile, 'policies'>,
  t: ReturnType<typeof useTranslations<never>>,
): ConsentTexts {
  const words = Object.fromEntries(TEXTS.map((name) => [name, t(`storefront.consent.${name}`)]));
  return {
    // Verified boundary: `TEXTS` names every text but the policy's.
    ...(words as Record<(typeof TEXTS)[number], string>),
    policy: policies.includes('privacy')
      ? { href: '/policies/privacy', text: t('storefront.consent.policy') }
      : null,
  };
}
