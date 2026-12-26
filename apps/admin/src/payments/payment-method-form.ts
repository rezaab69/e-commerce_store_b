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
  ZIBAL_TEST_MERCHANT,
  ZibalCredentials,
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
  zibal: 'zibal',
  cash_on_delivery: 'cashOnDelivery',
  bank_transfer: 'bankTransfer',
} as const satisfies Record<ProviderName, string>);

const CREDENTIALS = { zarinpal: ZarinpalCredentials, zibal: ZibalCredentials } as const;

/** Whether everybody pays into the same account in this mode, so that there is no ID to ask for. */
export function hasSharedAccount(provider: ProviderName, mode: PaymentMode): boolean {
  return provider === 'zibal' && mode === 'test';
}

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
  { displayName, merchantId, mode }: PaymentMethodValues,
  isNew: boolean,
): readonly FormIssue[] {
  const issues: FormIssue[] = [];
  if (displayName.trim() === '') issues.push({ path: 'displayName', code: 'too_small' });
  if (
    isGateway(provider) &&
    !hasSharedAccount(provider, mode) &&
    (isNew || merchantId.trim() !== '') &&
    !CREDENTIALS[provider].safeParse({ merchantId }).success
  ) {
    issues.push({ path: 'merchantId', code: 'invalid_format' });
  }
  return issues;
}

export function createBody(
  provider: ProviderName,
  { mode, displayName, merchantId, instructions, enabled }: PaymentMethodValues,
): z.output<typeof createPaymentProvider.body> {
  if (!isGateway(provider)) return { provider, displayName, instructions, enabled };
  const id = hasSharedAccount(provider, mode) ? ZIBAL_TEST_MERCHANT : merchantId.trim();
  return { provider, mode, displayName, credentials: { merchantId: id }, enabled };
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
