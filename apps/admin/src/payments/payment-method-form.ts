// The values of a payment method's form and what the API is sent for them (PAY-003, PAY-006,
// PAY-007). The credential is written, never read: editing starts with an empty field, and leaving it
// empty keeps the stored one.
import {
  type createPaymentProvider,
  type MANUAL_PAYMENT_METHODS,
  type PAYMENT_GATEWAYS,
  PAYMENT_GATEWAYS as GATEWAYS,
  type PAYMENT_MODES,
  type updatePaymentProvider,
  ZarinpalCredentials,
} from '@sb/contracts';
import type { z } from 'zod';

import type { Answer } from '../api.ts';

export type PaymentMethod = Answer<'getPaymentProvider'>;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export type GatewayName = (typeof PAYMENT_GATEWAYS)[number];
type ManualName = (typeof MANUAL_PAYMENT_METHODS)[number];
export type ProviderName = GatewayName | ManualName;

export function isGateway(provider: ProviderName): provider is GatewayName {
  return (GATEWAYS as readonly string[]).includes(provider);
}

/** The key of a provider's words in the message catalog, whose keys are in camel case. */
export const PROVIDER_KEY = Object.freeze({
  zarinpal: 'zarinpal',
  cash_on_delivery: 'cashOnDelivery',
  bank_transfer: 'bankTransfer',
} as const satisfies Record<ProviderName, string>);

export interface PaymentMethodValues {
  readonly mode: PaymentMode;
  readonly displayName: string;
  readonly merchantId: string;
  readonly instructions: string;
  readonly enabled: boolean;
}

export function paymentMethodValues(
  method: PaymentMethod | null,
  suggested: { readonly displayName: string; readonly mode: PaymentMode },
): PaymentMethodValues {
  return {
    mode: method?.mode ?? suggested.mode,
    displayName: method?.displayName ?? suggested.displayName,
    merchantId: '',
    instructions: method?.instructions ?? '',
    enabled: method?.enabled ?? true,
  };
}

interface FormIssue {
  readonly path: keyof PaymentMethodValues;
  readonly code: string;
}

/** What is wrong with the values, found before anything is sent. */
export function paymentMethodIssues(
  provider: ProviderName,
  { displayName, merchantId }: PaymentMethodValues,
  isNew: boolean,
): readonly FormIssue[] {
  const issues: FormIssue[] = [];
  if (displayName.trim() === '') issues.push({ path: 'displayName', code: 'too_small' });
  const needsCredential = isGateway(provider) && (isNew || merchantId.trim() !== '');
  if (needsCredential && !ZarinpalCredentials.safeParse({ merchantId }).success) {
    issues.push({ path: 'merchantId', code: 'invalid_format' });
  }
  return issues;
}

export function createBody(
  provider: ProviderName,
  { mode, displayName, merchantId, instructions, enabled }: PaymentMethodValues,
): z.output<typeof createPaymentProvider.body> {
  return isGateway(provider)
    ? { provider, mode, displayName, credentials: { merchantId: merchantId.trim() }, enabled }
    : { provider, displayName, instructions, enabled };
}

export function updateBody(
  provider: ProviderName,
  { displayName, merchantId, instructions, enabled }: PaymentMethodValues,
): z.output<typeof updatePaymentProvider.body> {
  if (!isGateway(provider)) return { displayName, instructions, enabled };
  const credential = merchantId.trim();
  return {
    displayName,
    enabled,
    ...(credential === '' ? {} : { credentials: { merchantId: credential } }),
  };
}

/** The field an issue of the API is shown at; `null` when the form has none for it. */
export function paymentFieldOf(path: string): keyof PaymentMethodValues | null {
  switch (path) {
    case 'credentials.merchantId':
      return 'merchantId';
    case 'displayName':
    case 'instructions':
    case 'enabled':
      return path;
    default:
      return null;
  }
}
