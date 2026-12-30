// The payments module's small adapters: credentials through the platform's `SecretBox`, events into
// the outbox, units of work, and the providers this process offers.
import { paymentAuthorized, paymentCaptured, paymentDisputed, paymentFailed } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';
import { z } from 'zod';

import type { ApiEnv } from '../../../env.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { SecretBox } from '../../../runtime/security/key-management.ts';
import { paymentCredentialsContext } from '../../../runtime/security/sealed-contexts.ts';
import type {
  CredentialVault,
  PaymentEventKind,
  PaymentDispute,
  PaymentEvents,
  PaymentSession,
  PaymentUnits,
  SealedCredentials,
} from '../application/ports.ts';
import type {
  PaymentProvider,
  PaymentProviders,
  ProviderCredentials,
} from '../application/provider.ts';
import type { BillingProvider } from '../../billing/index.ts';
import { AccountBillingProvider } from './billing-provider.ts';
import { fakeBank, FakePaymentProvider } from './fake-provider.ts';
import { ZarinpalProvider } from './zarinpal-provider.ts';
import { ZibalProvider } from './zibal-provider.ts';

/** The gateways this process offers; the fake one exists in automated tests alone. */
export function paymentProviders({
  APP_ENV,
  ZARINPAL_SANDBOX_URL,
  ZIBAL_TEST_URL,
}: Pick<ApiEnv, 'APP_ENV' | 'ZARINPAL_SANDBOX_URL' | 'ZIBAL_TEST_URL'>): PaymentProviders {
  const providers: PaymentProvider[] = [
    new ZarinpalProvider(fetch, ZARINPAL_SANDBOX_URL ?? null),
    new ZibalProvider(fetch, ZIBAL_TEST_URL ?? null),
  ];
  if (APP_ENV === 'test') providers.push(new FakePaymentProvider(fakeBank));
  return new Map(providers.map((provider) => [provider.name, provider]));
}

/** The platform's own account, for what stores pay it (ADR-025); `null` where it has none. */
export function billingProvider(
  providers: PaymentProviders,
  {
    APP_ENV,
    BILLING_ZARINPAL_MERCHANT_ID: merchantId,
    BILLING_ZARINPAL_MODE: mode,
  }: Pick<ApiEnv, 'APP_ENV' | 'BILLING_ZARINPAL_MERCHANT_ID' | 'BILLING_ZARINPAL_MODE'>,
): BillingProvider | null {
  const fake = providers.get('fake');
  if (APP_ENV === 'test' && fake !== undefined) {
    return new AccountBillingProvider(fake, {
      mode: 'test',
      credentials: { apiKey: 'platform', webhookSecret: 'platform' },
    });
  }
  const zarinpal = providers.get('zarinpal');
  return zarinpal === undefined || merchantId === undefined
    ? null
    : new AccountBillingProvider(zarinpal, { mode, credentials: { merchantId } });
}

const Credentials = z.record(z.string(), z.string());

/** Sealed for one method of one store: a row's ciphertext opens nowhere else. */
export class SecretBoxVault implements CredentialVault {
  readonly #box: SecretBox;

  constructor(box: SecretBox) {
    this.#box = box;
  }

  seal(
    storeId: Uuid,
    methodId: Uuid,
    credentials: ProviderCredentials,
  ): Promise<SealedCredentials> {
    return this.#box.seal(
      JSON.stringify(credentials),
      paymentCredentialsContext(storeId, methodId),
    );
  }

  async open(
    storeId: Uuid,
    methodId: Uuid,
    sealed: SealedCredentials,
  ): Promise<ProviderCredentials> {
    return Credentials.parse(
      JSON.parse(await this.#box.open(sealed, paymentCredentialsContext(storeId, methodId))),
    );
  }
}

const DEFINITIONS = {
  authorized: paymentAuthorized,
  captured: paymentCaptured,
  failed: paymentFailed,
} as const;

export class OutboxPaymentEvents implements PaymentEvents {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  async record(kind: PaymentEventKind, session: PaymentSession, occurredAt: Date): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Payment events are recorded in a unit of work');
    await recordEvent(transaction, DEFINITIONS[kind], {
      aggregateId: session.id,
      storeId: this.#units.context.storeId,
      // The provider's word, whoever asked for it.
      actor: { type: 'system', id: null },
      occurredAt,
      data: {
        paymentSessionId: encodeTypeId(ID_PREFIXES.paymentSession, session.id),
        cartId: encodeTypeId(ID_PREFIXES.cart, session.cartId),
        mode: session.mode,
      },
    });
  }

  async disputed(
    session: PaymentSession,
    { amount, id, status, updatedAt }: PaymentDispute,
    { orderId, isNew }: { readonly orderId: Uuid | null; readonly isNew: boolean },
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Payment events are recorded in a unit of work');
    await recordEvent(transaction, paymentDisputed, {
      aggregateId: session.id,
      storeId: this.#units.context.storeId,
      actor: { type: 'system', id: null },
      occurredAt: updatedAt,
      data: {
        paymentSessionId: encodeTypeId(ID_PREFIXES.paymentSession, session.id),
        disputeId: encodeTypeId(ID_PREFIXES.paymentDispute, id),
        orderId: orderId === null ? null : encodeTypeId(ID_PREFIXES.order, orderId),
        isNew,
        status,
        amount: { amount: amount.amount, currency: amount.currency },
      },
    });
  }
}

export function paymentUnits(units: UnitOfWork): PaymentUnits {
  return {
    run: (context, fn) => units.run(context, fn),
    isOpen: () => units.controlTransaction() !== undefined,
  };
}
