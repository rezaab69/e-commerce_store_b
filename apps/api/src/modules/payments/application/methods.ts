// The merchant's payment methods (PAY-001, PAY-003, PAY-006, PAY-007; API design §10.2), in the
// store's unit of work, which the tenant interceptor opened after checking `payments:manage`.
// Credentials are sealed as they come in; nothing here ever returns them.
import {
  type AppError,
  appError,
  err,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import {
  hintOf,
  methodIssues,
  type MethodRules,
  type PaymentMethod,
  type PaymentMode,
} from '../domain/method.ts';
import type { MethodDependencies } from './ports.ts';
import type { ProviderCredentials } from './provider.ts';

/** The store the change is made in. */
export interface PaymentStore {
  readonly storeId: Uuid;
  readonly currency: string;
  /** A partner's store to build in, where nobody pays (ADR-027). */
  readonly isDevelopment?: boolean;
}

export interface NewMethod {
  readonly provider: string;
  readonly mode: PaymentMode;
  readonly displayName: string;
  readonly enabled: boolean;
  readonly instructions?: string;
  readonly credentials?: ProviderCredentials;
}

export interface MethodChange {
  readonly displayName?: string;
  readonly enabled?: boolean;
  readonly instructions?: string;
  readonly credentials?: ProviderCredentials;
}

const NOT_FOUND = notFoundError('Payment method');

const ONLY_TESTS = validationError([
  {
    path: 'mode',
    code: 'development_store',
    message: 'A development store takes test payments only.',
  },
]);

const TAKEN = appError('conflict', 'The store has this payment method already.', {
  issues: [
    { path: 'provider', code: 'taken', message: 'The store has this payment method already.' },
  ],
});

const IN_USE = appError(
  'conflict',
  'Shoppers have paid with this method, and its payments still need it. Disable it instead.',
);

/** Of another provider's form, or a test account's where a live one is asked for. */
const WRONG_CREDENTIALS = validationError([
  {
    path: 'credentials.merchantId',
    code: 'invalid_format',
    message: 'This is no account of the provider in this mode.',
  },
]);
const MANUAL: MethodRules = Object.freeze({ manual: true, currencies: null });

/** A method as the checkout offers it. */
export interface OfferedMethod extends PaymentMethod {
  /** Paid outside the platform, and marked paid by the merchant. */
  readonly manual: boolean;
  /** Whether a payment with it can be taken later (PAY-009). */
  readonly canHold: boolean;
}

export class PaymentMethods {
  readonly #deps: MethodDependencies;

  constructor(deps: MethodDependencies) {
    this.#deps = deps;
  }

  #rulesOf(provider: string): MethodRules {
    const adapter = this.#deps.providers.get(provider);
    return adapter === undefined ? MANUAL : { manual: false, currencies: adapter.currencies };
  }

  /** Whether the provider keeps a payment for days before its money is taken (PAY-009). */
  canHold(provider: string): boolean {
    return this.#deps.providers.get(provider)?.capabilities.manualCapture ?? false;
  }

  list(): Promise<readonly PaymentMethod[]> {
    return this.#deps.methods().list();
  }

  /** What a shopper may pay with in `currency`: not what a provider that is away offers. */
  async offered(currency: string): Promise<readonly OfferedMethod[]> {
    const methods = await this.list();
    return methods.flatMap((method) => {
      const { enabled, provider, mode } = method;
      const { currencies, manual } = this.#rulesOf(provider);
      const isOffered =
        enabled &&
        (currencies === null || currencies.includes(currency)) &&
        !this.#deps.health.isAway({ provider, mode });
      return isOffered ? [{ ...method, manual, canHold: this.canHold(provider) }] : [];
    });
  }

  /** Whether a method that is on takes `currency`, whether its provider answers now or not. */
  async hasEnabled(currency: string): Promise<boolean> {
    return (await this.list()).some(({ enabled, provider }) => {
      const { currencies } = this.#rulesOf(provider);
      return enabled && (currencies === null || currencies.includes(currency));
    });
  }

  /** `test` while any method that is on takes no real money; `null` while none is on (PAY-006). */
  async mode(): Promise<PaymentMode | null> {
    const enabled = (await this.list()).filter((method) => method.enabled);
    if (enabled.length === 0) return null;
    return enabled.some(({ mode }) => mode === 'test') ? 'test' : 'live';
  }

  async get(id: Uuid): Promise<Result<PaymentMethod, AppError>> {
    const method = await this.#deps.methods().find(id);
    return method === null ? err(NOT_FOUND) : ok(method);
  }

  async create(store: PaymentStore, input: NewMethod): Promise<Result<PaymentMethod, AppError>> {
    const { provider, credentials, instructions } = input;
    const rules = this.#rulesOf(provider);
    invariant(rules.manual || credentials !== undefined, `${provider} needs credentials`);
    const issues = methodIssues(
      rules,
      {
        enabled: input.enabled,
        credentials: credentials !== undefined,
        instructions: instructions !== undefined,
      },
      store.currency,
    );
    if (issues.length > 0) return err(validationError(issues));
    if (store.isDevelopment === true && !rules.manual && input.mode === 'live') {
      return err(ONLY_TESTS);
    }
    if (!this.#fits(provider, input.mode, credentials)) return err(WRONG_CREDENTIALS);
    const repository = this.#deps.methods();
    await repository.lock();
    const others = await repository.list();
    const now = this.#deps.clock.now();
    const id = this.#deps.ids.next();
    const method: PaymentMethod = {
      id,
      provider,
      mode: input.mode,
      displayName: input.displayName,
      enabled: input.enabled,
      position: Math.max(0, ...others.map(({ position }) => position + 1)),
      instructions: instructions ?? '',
      credentialsHint: credentials === undefined ? null : this.#hint(provider, credentials),
      createdAt: now,
      updatedAt: now,
    };
    const sealed =
      credentials === undefined
        ? null
        : await this.#deps.vault.seal(store.storeId, id, credentials);
    if (method.enabled) await repository.disableOthers(method, now);
    return (await repository.insert(method, sealed)) ? ok(method) : err(TAKEN);
  }

  async update(
    store: PaymentStore,
    id: Uuid,
    change: MethodChange,
  ): Promise<Result<PaymentMethod, AppError>> {
    const repository = this.#deps.methods();
    await repository.lock();
    const current = await repository.find(id);
    if (current === null) return err(NOT_FOUND);
    const { credentials, instructions } = change;
    const issues = methodIssues(
      this.#rulesOf(current.provider),
      {
        // Only turning it on is checked: an enabled method stays editable whatever changed since.
        enabled: change.enabled === true && !current.enabled,
        credentials: credentials !== undefined,
        instructions: instructions !== undefined,
      },
      store.currency,
    );
    if (issues.length > 0) return err(validationError(issues));
    if (!this.#fits(current.provider, current.mode, credentials)) return err(WRONG_CREDENTIALS);
    const now = this.#deps.clock.now();
    const method: PaymentMethod = {
      ...current,
      displayName: change.displayName ?? current.displayName,
      enabled: change.enabled ?? current.enabled,
      instructions: instructions ?? current.instructions,
      credentialsHint:
        credentials === undefined
          ? current.credentialsHint
          : this.#hint(current.provider, credentials),
      updatedAt: now,
    };
    if (method.enabled && !current.enabled) await repository.disableOthers(method, now);
    if (credentials === undefined) await repository.update(method);
    else {
      await repository.update(method, await this.#deps.vault.seal(store.storeId, id, credentials));
    }
    return ok(method);
  }

  async delete(id: Uuid): Promise<Result<PaymentMethod, AppError>> {
    const repository = this.#deps.methods();
    await repository.lock();
    const method = await repository.find(id);
    if (method === null) return err(NOT_FOUND);
    if (await repository.isUsed(id)) return err(IN_USE);
    await repository.delete(id);
    return ok(method);
  }

  /** Whether the credentials, if any, are ones the provider could know in this mode. */
  #fits(provider: string, mode: PaymentMode, credentials: ProviderCredentials | undefined) {
    if (credentials === undefined) return true;
    return this.#deps.providers.get(provider)?.accepts(mode, credentials) ?? false;
  }

  #hint(provider: string, credentials: ProviderCredentials): string {
    const adapter = this.#deps.providers.get(provider);
    invariant(adapter !== undefined, `No adapter for ${provider}`);
    return hintOf(adapter.identifierOf(credentials));
  }
}
