import {
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
  type Provider,
} from '@nestjs/common';
import { type Clock, type IdGenerator, invariant, InvariantError } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import type { EmailProvider } from '../../runtime/email/email.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { RandomSecretTokens } from '../../runtime/security/secret-tokens.ts';
import {
  API_ENV,
  CLOCK,
  DATABASE,
  EMAIL_PROVIDER,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
  STORE_ACCESS,
} from '../../runtime/tokens.ts';
import {
  BillingModule,
  BillingSubscriptions,
  EntitlementsService,
  SubscriptionBilling,
  UsageMeters,
} from '../billing/index.ts';
import { DomainsModule, PlatformDomains } from '../domains/index.ts';
import {
  Argon2PasswordHasher,
  IdentityAccounts,
  IdentityModule,
  IdentityWorkerModule,
} from '../identity/index.ts';
import { FEATURE_FLAGS, type FeatureFlags, PlatformModule } from '../platform/index.ts';
import type {
  FlagsReader,
  InvitationEmailRequests,
  InvitationEmailSender,
  ProvisioningStep,
  StoreEntitlementsReader,
  TenancyDependencies,
} from './application/ports.ts';
import { createTenancyUseCases, type TenancyUseCases } from './application/use-cases.ts';
import { QueuedInvitationEmailRequests } from './infrastructure/invitation-email-queue.ts';
import {
  adminInvitationLinks,
  LocalizedInvitationEmailSender,
} from './infrastructure/invitation-email-sender.ts';
import { OrderNumbers } from './infrastructure/order-numbers.ts';
import { storeSettingsOf } from './infrastructure/postgres-store-settings.ts';
import { StoreDirectory } from './infrastructure/store-directory.ts';
import { PostgresTenancyStore } from './infrastructure/postgres-tenancy-store.ts';
import { countersStep, settingsStep } from './infrastructure/provisioning-steps.ts';
import {
  CloseStore,
  type ClosingDependencies,
  FollowSubscription,
  ReopenStore,
  StaffStoreActions,
} from './application/closing.ts';
import { SavedViews } from './application/saved-views.ts';
import { savedViewsOf } from './infrastructure/postgres-saved-views.ts';
import { SavedViewsController } from './interface/saved-views.controller.ts';
import { SendStoreNotice } from './application/notices.ts';
import {
  adminStoreLinks,
  LocalizedStoreNoticeSender,
} from './infrastructure/store-notice-emails.ts';
import {
  StoreNoticeProcessor,
  StoreNoticeSubscriber,
  SubscriptionStatusSubscriber,
} from './interface/store-life.subscriber.ts';
import { GetCheckoutSettings } from './application/checkout-settings.ts';
import { GetInvoiceSettings } from './application/invoice-settings.ts';
import { GetReviewSettings } from './application/review-settings.ts';
import { GetTrackingSettings } from './application/tracking-settings.ts';
import { GetCustomerAccounts } from './application/customer-accounts.ts';
import { LaunchStore } from './application/launch.ts';
import { LaunchChecks } from './application/launch-checks.ts';
import { Partners } from './application/partners.ts';
import { StorefrontDoor } from './application/storefront-settings.ts';
import { storefrontAccessKey } from './infrastructure/access-key.ts';
import { StoreSender } from './application/notification-settings.ts';
import { StoreBusiness } from './application/settings.ts';
import { StoreStaff } from './application/store-staff.ts';
import { StoreUsageCounts } from './application/store-usage.ts';
import { GetTaxSettings } from './application/tax-settings.ts';
import { ProvisioningSteps } from './application/provisioning-steps.ts';
import { AccountOrganizationHook } from './interface/account-organization.hook.ts';
import { InvitationAcceptanceController } from './interface/invitation-acceptance.controller.ts';
import { InvitationEmailProcessor } from './interface/invitation-email.processor.ts';
import { LaunchController } from './interface/launch.controller.ts';
import { OrganizationAccess } from './interface/organization-access.ts';
import { PartnersController } from './interface/partners.controller.ts';
import { TenancyStoreAccess } from './interface/store-access.ts';
import { StaffController } from './interface/staff.controller.ts';
import { SettingsController } from './interface/settings.controller.ts';
import { TenancyController } from './interface/tenancy.controller.ts';
import { TENANCY_USE_CASES } from './tenancy.tokens.ts';

/** v1 runs one cell (system architecture §7.6); every store is placed in it. */
const CELL_ID = 'cell-1';

const INVITATION_QUEUE = Symbol('INVITATION_QUEUE');

/** The billing and platform modules, as tenancy uses them. */
interface Plans {
  readonly subscriptions: Pick<BillingSubscriptions, 'startTrial'>;
  readonly entitlements: StoreEntitlementsReader;
  readonly flags: FlagsReader;
}

/** What both processes build the same way. */
function dependencies(
  env: ApiEnv,
  db: RuntimeDatabase,
  clock: Clock,
  ids: IdGenerator,
  domains: PlatformDomains,
  units: UnitOfWork,
  accounts: IdentityAccounts,
  plans: Plans,
  email: {
    readonly requests: InvitationEmailRequests;
    readonly sender: InvitationEmailSender;
  },
  provisioning: Iterable<ProvisioningStep>,
): TenancyDependencies {
  return {
    store: new PostgresTenancyStore(db, domains, plans.subscriptions, units),
    settings: storeSettingsOf(units),
    entitlements: plans.entitlements,
    flags: plans.flags,
    clock,
    ids,
    provisioning,
    cellId: CELL_ID,
    accounts,
    passwords: new Argon2PasswordHasher(),
    tokens: new RandomSecretTokens(),
    invitationEmails: email.requests,
    invitationSender: email.sender,
    links: adminInvitationLinks(env.ADMIN_URL),
  };
}

/** A port this process never uses: the API does not send email, the worker does not enqueue it. */
function notInThisProcess(what: string): () => Promise<never> {
  return () => Promise.reject(new InvariantError(`${what} does not happen in this process`));
}

/** The worker sends invitation emails: it creates no store and serves no `GET /me`. */
const WORKER_PLANS: Plans = {
  subscriptions: { startTrial: notInThisProcess('Starting a trial') },
  entitlements: {
    organizationStoreLimit: notInThisProcess('Reading entitlements'),
    assertWithinLimit: notInThisProcess('Reading entitlements'),
    forStores: notInThisProcess('Reading entitlements'),
  },
  flags: { evaluateAll: notInThisProcess('Evaluating flags') },
};

@Injectable()
class InvitationQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(INVITATION_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** What the checkout asks for, and what happens when it is left, in the open unit of work. */
const checkoutSettingsProvider = {
  provide: GetCheckoutSettings,
  inject: [UnitOfWork],
  useFactory: (units: UnitOfWork) => new GetCheckoutSettings({ settings: storeSettingsOf(units) }),
};

/** What a store does with reviews, in the open unit of work of either process (P6-WP8). */
const reviewSettingsProvider = {
  provide: GetReviewSettings,
  inject: [UnitOfWork],
  useFactory: (units: UnitOfWork) => new GetReviewSettings({ settings: storeSettingsOf(units) }),
};

/** The numbers of orders, in the open unit of work (P4-WP7). */
const orderNumbersProvider = {
  provide: OrderNumbers,
  inject: [UnitOfWork],
  useFactory: (units: UnitOfWork) => new OrderNumbers(units),
};

/** Whom and in whose name the notifications module writes, in the open unit of work (P4-WP10). */
const notificationProviders = [
  {
    provide: StoreSender,
    inject: [UnitOfWork, CLOCK],
    useFactory: (units: UnitOfWork, clock: Clock) =>
      new StoreSender({ settings: storeSettingsOf(units), clock }),
  },
  {
    provide: StoreStaff,
    inject: [DATABASE, PlatformDomains, UnitOfWork, IdentityAccounts],
    useFactory: (
      db: RuntimeDatabase,
      domains: PlatformDomains,
      units: UnitOfWork,
      accounts: IdentityAccounts,
    ) =>
      new StoreStaff({
        store: new PostgresTenancyStore(db, domains, WORKER_PLANS.subscriptions, units),
        accounts,
      }),
  },
];

/** What closes a store, and what makes it follow its subscription, in the open unit of work. */
const CLOSING = Symbol('CLOSING');

const closingProvider: Provider = {
  provide: CLOSING,
  inject: [
    DATABASE,
    CLOCK,
    PlatformDomains,
    UnitOfWork,
    BillingSubscriptions,
    SubscriptionBilling,
    EntitlementsService,
  ],
  useFactory: (
    db: RuntimeDatabase,
    clock: Clock,
    domains: PlatformDomains,
    units: UnitOfWork,
    subscriptions: BillingSubscriptions,
    billing: SubscriptionBilling,
    entitlements: EntitlementsService,
  ): ClosingDependencies => ({
    clock,
    entitlements,
    store: new PostgresTenancyStore(db, domains, subscriptions, units),
    subscriptions: {
      statusOf: (storeId) => subscriptions.statusOf(storeId),
      stop: (storeId) => billing.stop(storeId),
    },
  }),
};

/** The tenancy module of the HTTP process; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [IdentityModule, DomainsModule, BillingModule, PlatformModule],
  controllers: [
    TenancyController,
    SettingsController,
    LaunchController,
    StaffController,
    InvitationAcceptanceController,
    PartnersController,
    SavedViewsController,
  ],
  providers: [
    {
      provide: SavedViews,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork): SavedViews =>
        new SavedViews({ clock, ids, views: savedViewsOf(units) }),
    },
    {
      provide: INVITATION_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('email', producerQueueOptions(env, 'sb-api-invitation-email')),
    },
    InvitationQueueCloser,
    {
      provide: TENANCY_USE_CASES,
      inject: [
        API_ENV,
        DATABASE,
        CLOCK,
        ID_GENERATOR,
        PlatformDomains,
        UnitOfWork,
        IdentityAccounts,
        BillingSubscriptions,
        EntitlementsService,
        FEATURE_FLAGS,
        INVITATION_QUEUE,
        LOGGER,
        ERROR_REPORTER,
        ProvisioningSteps,
      ],
      useFactory: (
        env: ApiEnv,
        db: RuntimeDatabase,
        clock: Clock,
        ids: IdGenerator,
        domains: PlatformDomains,
        units: UnitOfWork,
        accounts: IdentityAccounts,
        subscriptions: BillingSubscriptions,
        entitlements: EntitlementsService,
        flags: FeatureFlags,
        queue: Queue,
        logger: Logger,
        errors: ErrorReporter,
        provisioning: ProvisioningSteps,
      ): TenancyUseCases =>
        createTenancyUseCases(
          dependencies(
            env,
            db,
            clock,
            ids,
            domains,
            units,
            accounts,
            { subscriptions, entitlements, flags },
            {
              requests: new QueuedInvitationEmailRequests(queue, units, (error) => {
                logger.error(
                  { event: 'tenancy.invitation_email_not_queued', err: error },
                  'An invitation email could not be queued',
                );
                errors.report(error);
              }),
              sender: { send: notInThisProcess('Sending email') },
            },
            provisioning,
          ),
        ),
    },
    {
      provide: ProvisioningSteps,
      inject: [UnitOfWork, CLOCK],
      useFactory: (units: UnitOfWork, clock: Clock): ProvisioningSteps =>
        new ProvisioningSteps([settingsStep(units, clock), countersStep(units)]),
    },
    {
      provide: LaunchChecks,
      inject: [PlatformDomains, UnitOfWork],
      useFactory: (domains: PlatformDomains, units: UnitOfWork): LaunchChecks => {
        const checks = new LaunchChecks();
        checks.suggest('domain', async ({ id }) => {
          const transaction = units.controlTransaction();
          invariant(transaction !== undefined, 'The setup guide reads in a unit of work');
          return domains.hasOwnDomain(transaction, id);
        });
        return checks;
      },
    },
    {
      provide: LaunchStore,
      inject: [
        DATABASE,
        CLOCK,
        PlatformDomains,
        UnitOfWork,
        IdentityAccounts,
        BillingSubscriptions,
        LaunchChecks,
      ],
      useFactory: (
        db: RuntimeDatabase,
        clock: Clock,
        domains: PlatformDomains,
        units: UnitOfWork,
        accounts: IdentityAccounts,
        subscriptions: BillingSubscriptions,
        checks: LaunchChecks,
      ) =>
        new LaunchStore(
          {
            clock,
            settings: storeSettingsOf(units),
            store: new PostgresTenancyStore(db, domains, subscriptions, units),
            accounts,
          },
          checks,
        ),
    },
    closingProvider,
    {
      provide: CloseStore,
      inject: [CLOSING],
      useFactory: (deps: ClosingDependencies) => new CloseStore(deps),
    },
    {
      provide: StaffStoreActions,
      inject: [CLOSING],
      useFactory: (deps: ClosingDependencies) => new StaffStoreActions(deps),
    },
    {
      provide: ReopenStore,
      inject: [CLOSING],
      useFactory: (deps: ClosingDependencies) => new ReopenStore(deps),
    },
    {
      provide: StoreUsageCounts,
      inject: [DATABASE, PlatformDomains, BillingSubscriptions, UnitOfWork],
      useFactory: (
        db: RuntimeDatabase,
        domains: PlatformDomains,
        subscriptions: BillingSubscriptions,
        units: UnitOfWork,
      ) => new StoreUsageCounts(new PostgresTenancyStore(db, domains, subscriptions, units)),
    },
    {
      // What the storefront asks at the door, in the open unit of work (P5-WP9).
      provide: StorefrontDoor,
      inject: [API_ENV, UnitOfWork],
      useFactory: (env: ApiEnv, units: UnitOfWork) =>
        new StorefrontDoor({
          settings: storeSettingsOf(units),
          passwords: new Argon2PasswordHasher(),
          accessKeyOf: storefrontAccessKey(env.PREVIEW_TOKEN_KEYS),
        }),
    },
    {
      // Who the business behind the store is, in the open unit of work (P4-WP11).
      provide: StoreBusiness,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new StoreBusiness({ settings: storeSettingsOf(units) }),
    },
    AccountOrganizationHook,
    OrganizationAccess,
    {
      provide: Partners,
      inject: [DATABASE, CLOCK, PlatformDomains, BillingSubscriptions, UnitOfWork],
      useFactory: (
        db: RuntimeDatabase,
        clock: Clock,
        domains: PlatformDomains,
        subscriptions: BillingSubscriptions,
        units: UnitOfWork,
      ) =>
        new Partners({ clock, store: new PostgresTenancyStore(db, domains, subscriptions, units) }),
    },
    // The tenant interceptor's answer to "may this request act on this store?" (P1.3.1).
    { provide: STORE_ACCESS, useClass: TenancyStoreAccess },
    {
      provide: StoreDirectory,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new StoreDirectory(db),
    },
    {
      // How a store numbers its invoices, in the open unit of work (P6-WP7).
      provide: GetInvoiceSettings,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) =>
        new GetInvoiceSettings({ settings: storeSettingsOf(units) }),
    },
    reviewSettingsProvider,
    {
      // The pixels of a store, in the open unit of work (P6-WP5).
      provide: GetTrackingSettings,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) =>
        new GetTrackingSettings({ settings: storeSettingsOf(units) }),
    },
    {
      // Whether a store has customer accounts, in the open unit of work (P4-WP3).
      provide: GetCustomerAccounts,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) =>
        new GetCustomerAccounts({ settings: storeSettingsOf(units) }),
    },
    checkoutSettingsProvider,
    orderNumbersProvider,
    ...notificationProviders,
    {
      // How a store charges tax, in the open unit of work (P4-WP4).
      provide: GetTaxSettings,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new GetTaxSettings({ settings: storeSettingsOf(units) }),
    },
  ],
  exports: [
    STORE_ACCESS,
    OrganizationAccess,
    Partners,
    LaunchChecks,
    ProvisioningSteps,
    StorefrontDoor,
    StoreBusiness,
    StoreDirectory,
    GetCheckoutSettings,
    GetCustomerAccounts,
    GetInvoiceSettings,
    GetReviewSettings,
    GetTrackingSettings,
    OrderNumbers,
    GetTaxSettings,
    StaffStoreActions,
    StoreSender,
    StoreStaff,
  ],
})
export class TenancyModule {
  constructor(
    @Inject(UsageMeters) meters: UsageMeters,
    @Inject(StoreUsageCounts) counts: StoreUsageCounts,
  ) {
    meters.register('staff.max', (storeId) => counts.staff(storeId));
    meters.register('stores.max', (storeId) => counts.stores(storeId));
  }
}

/** The tenancy module of the worker process: a store's status, and the emails about stores. */
@Module({
  imports: [IdentityWorkerModule, DomainsModule, BillingModule],
  providers: [
    {
      provide: TENANCY_USE_CASES,
      inject: [
        API_ENV,
        DATABASE,
        CLOCK,
        ID_GENERATOR,
        PlatformDomains,
        UnitOfWork,
        IdentityAccounts,
        EMAIL_PROVIDER,
      ],
      useFactory: (
        env: ApiEnv,
        db: RuntimeDatabase,
        clock: Clock,
        ids: IdGenerator,
        domains: PlatformDomains,
        units: UnitOfWork,
        accounts: IdentityAccounts,
        email: EmailProvider,
      ): TenancyUseCases =>
        createTenancyUseCases(
          dependencies(
            env,
            db,
            clock,
            ids,
            domains,
            units,
            accounts,
            WORKER_PLANS,
            {
              requests: { request: notInThisProcess('Queueing email') },
              sender: new LocalizedInvitationEmailSender(email),
            },
            // The worker creates no store, so it never provisions one.
            [],
          ),
        ),
    },
    InvitationEmailProcessor,
    closingProvider,
    {
      provide: SubscriptionStatusSubscriber,
      inject: [CLOSING],
      useFactory: (deps: ClosingDependencies) =>
        new SubscriptionStatusSubscriber(new FollowSubscription(deps)),
    },
    {
      provide: INVITATION_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('email', producerQueueOptions(env, 'sb-worker-store-notices')),
    },
    InvitationQueueCloser,
    {
      provide: StoreNoticeSubscriber,
      inject: [INVITATION_QUEUE],
      useFactory: (queue: Queue) => new StoreNoticeSubscriber(queue),
    },
    {
      provide: StoreNoticeProcessor,
      inject: [API_ENV, CLOSING, StoreStaff, BillingSubscriptions, EMAIL_PROVIDER],
      useFactory: (
        env: ApiEnv,
        { store }: ClosingDependencies,
        staff: StoreStaff,
        subscriptions: BillingSubscriptions,
        email: EmailProvider,
      ) =>
        new StoreNoticeProcessor(
          new SendStoreNotice({
            store,
            staff,
            subscriptions,
            sender: new LocalizedStoreNoticeSender(email),
            links: adminStoreLinks(env.ADMIN_URL),
          }),
        ),
    },
    checkoutSettingsProvider,
    reviewSettingsProvider,
    orderNumbersProvider,
    ...notificationProviders,
    {
      provide: StoreDirectory,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new StoreDirectory(db),
    },
  ],
  exports: [
    GetCheckoutSettings,
    GetReviewSettings,
    OrderNumbers,
    InvitationEmailProcessor,
    StoreDirectory,
    StoreNoticeProcessor,
    StoreNoticeSubscriber,
    StoreSender,
    StoreStaff,
    SubscriptionStatusSubscriber,
  ],
})
export class TenancyWorkerModule {}
