// Store settings in the Admin API (API design §10.2): the general group (TEN-005), customer
// accounts (IDN-013), the checkout (CHK-011), notifications (NTF-001), taxes (TAX-001) and the online store's preferences (TEN-007). The tenant interceptor admits the caller to the store, checks the route's permission and opens the store's
// unit of work (P1.3.1, P1.4.2); `If-Match` arrives as `expectedVersion` (API design §6.2).
import { Controller, Inject } from '@nestjs/common';
import {
  getCheckoutSettings,
  getCustomerAccountsSettings,
  getGeneralSettings,
  getNotificationSettings,
  getStorefrontSettings,
  type RouteInput,
  type RouteReplyBody,
  getTaxSettings,
  updateCheckoutSettings,
  updateCustomerAccountsSettings,
  updateNotificationSettings,
  updateStorefrontSettings,
  updateTaxSettings,
  updateGeneralSettings,
} from '@sb/contracts';

import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { StorefrontSettingsRecord } from '../application/ports.ts';
import type { GeneralSettingsView } from '../application/settings.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';

type GeneralSettingsBody = RouteReplyBody<typeof getGeneralSettings, 200>;

function generalSettingsBody(settings: GeneralSettingsView): GeneralSettingsBody {
  return {
    name: settings.name,
    timezone: settings.timezone,
    contactEmail: settings.contactEmail,
    legalName: settings.legalName,
    address: { ...settings.address },
    unitSystem: settings.unitSystem,
    weightUnit: settings.weightUnit,
    orderNumberPrefix: settings.orderNumberPrefix,
    orderNumberSuffix: settings.orderNumberSuffix,
    version: settings.version,
  };
}

/** The preferences without the password's hash, which never leaves the server. */
function storefrontBody({
  homeTitle,
  homeDescription,
  isPasswordEnabled,
  passwordHash,
  version,
}: StorefrontSettingsRecord): RouteReplyBody<typeof getStorefrontSettings, 200> {
  const hasPassword = passwordHash !== null;
  return { homeTitle, homeDescription, isPasswordEnabled, hasPassword, version };
}

@Controller()
export class SettingsController {
  readonly #useCases: TenancyUseCases;

  constructor(@Inject(TENANCY_USE_CASES) useCases: TenancyUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(getGeneralSettings)
  async getGeneralSettings(@CurrentStore() store: StoreContext): Promise<GeneralSettingsBody> {
    return generalSettingsBody(
      orProblem(await this.#useCases.getGeneralSettings.execute(store.storeId)),
    );
  }

  @Endpoint(updateGeneralSettings)
  async updateGeneralSettings(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body, expectedVersion }: RouteInput<typeof updateGeneralSettings>,
  ): Promise<GeneralSettingsBody> {
    const outcome = orProblem(
      await this.#useCases.updateGeneralSettings.execute(store.storeId, expectedVersion, body),
    );
    if (outcome.kind === 'conflict') versionConflict(generalSettingsBody(outcome.current));
    return generalSettingsBody(outcome.settings);
  }

  @Endpoint(getCustomerAccountsSettings)
  async getCustomerAccounts(): Promise<RouteReplyBody<typeof getCustomerAccountsSettings, 200>> {
    const { enabled, version } = await this.#useCases.getCustomerAccounts.execute();
    return { enabled, version };
  }

  @Endpoint(updateCustomerAccountsSettings)
  async updateCustomerAccounts(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body, expectedVersion }: RouteInput<typeof updateCustomerAccountsSettings>,
  ): Promise<RouteReplyBody<typeof updateCustomerAccountsSettings, 200>> {
    const outcome = orProblem(
      await this.#useCases.updateCustomerAccounts.execute(store.storeId, expectedVersion, body),
    );
    if (outcome.kind === 'conflict') versionConflict({ ...outcome.current });
    return { ...outcome.settings };
  }

  @Endpoint(getCheckoutSettings)
  async getCheckout(): Promise<RouteReplyBody<typeof getCheckoutSettings, 200>> {
    return { ...(await this.#useCases.getCheckoutSettings.execute()) };
  }

  @Endpoint(updateCheckoutSettings)
  async updateCheckout(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body, expectedVersion }: RouteInput<typeof updateCheckoutSettings>,
  ): Promise<RouteReplyBody<typeof updateCheckoutSettings, 200>> {
    const outcome = orProblem(
      await this.#useCases.updateCheckoutSettings.execute(store.storeId, expectedVersion, body),
    );
    if (outcome.kind === 'conflict') versionConflict({ ...outcome.current });
    const { version, ...settings } = outcome.settings;
    noteAudit(settings);
    return { ...settings, version };
  }

  @Endpoint(getStorefrontSettings)
  async getStorefront(): Promise<RouteReplyBody<typeof getStorefrontSettings, 200>> {
    return storefrontBody(await this.#useCases.getStorefrontSettings.execute());
  }

  @Endpoint(updateStorefrontSettings)
  async updateStorefront(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { body, expectedVersion }: RouteInput<typeof updateStorefrontSettings>,
  ): Promise<RouteReplyBody<typeof updateStorefrontSettings, 200>> {
    const outcome = orProblem(
      await this.#useCases.updateStorefrontSettings.execute(storeId, expectedVersion, body),
    );
    if (outcome.kind === 'conflict') versionConflict(storefrontBody(outcome.current));
    // Which settings, never the password.
    noteAudit({ changed: Object.keys(body).sort().join(', ') });
    return storefrontBody(outcome.settings);
  }

  @Endpoint(getNotificationSettings)
  async getNotifications(): Promise<RouteReplyBody<typeof getNotificationSettings, 200>> {
    return { ...(await this.#useCases.getNotificationSettings.execute()) };
  }

  @Endpoint(updateNotificationSettings)
  async updateNotifications(
    @ContractInput() { body, expectedVersion }: RouteInput<typeof updateNotificationSettings>,
  ): Promise<RouteReplyBody<typeof updateNotificationSettings, 200>> {
    const outcome = await this.#useCases.updateNotificationSettings.execute(expectedVersion, body);
    if (outcome.kind === 'conflict') versionConflict({ ...outcome.current });
    const { version, ...settings } = outcome.settings;
    noteAudit(settings);
    return { ...settings, version };
  }

  @Endpoint(getTaxSettings)
  async getTaxes(): Promise<RouteReplyBody<typeof getTaxSettings, 200>> {
    return { ...(await this.#useCases.getTaxSettings.execute()) };
  }

  @Endpoint(updateTaxSettings)
  async updateTaxes(
    @ContractInput() { body, expectedVersion }: RouteInput<typeof updateTaxSettings>,
  ): Promise<RouteReplyBody<typeof updateTaxSettings, 200>> {
    const outcome = orProblem(
      await this.#useCases.updateTaxSettings.execute(expectedVersion, body),
    );
    if (outcome.kind === 'conflict') versionConflict({ ...outcome.current });
    const { version, ...settings } = outcome.settings;
    noteAudit(settings);
    return { ...settings, version };
  }
}
