import {
  type FactoryProvider,
  Inject,
  Injectable,
  Module,
  type OnModuleInit,
} from '@nestjs/common';
import { type Clock, type IdGenerator, invariant, type Uuid } from '@sb/core';

import { DomPurifyRichTextSanitizer } from '../../runtime/security/rich-text.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CustomersModule, PersonalData } from '../customers/index.ts';
import {
  MediaAccess,
  MediaModule,
  type MediaReferenceCounter,
  MediaReferenceRegistry,
} from '../media/index.ts';
import {
  LaunchChecks,
  ProvisioningSteps,
  StoreBusiness,
  StoreDirectory,
  TenancyModule,
} from '../tenancy/index.ts';
import { MenuUseCases, ShownMenus } from './application/menus.ts';
import { ContactMessages } from './application/contact.ts';
import { PageUseCases } from './application/pages.ts';
import { PolicyUseCases, ShownPolicies } from './application/policies.ts';
import {
  MovedAddresses,
  type RedirectDependencies,
  RedirectUseCases,
} from './application/redirects.ts';
import { ShownContent } from './application/shown-content.ts';
import { MENU_USE_CASES } from './content.tokens.ts';
import { POLICY_TYPES } from './domain/policies.ts';
import { messagePersonalData } from './infrastructure/message-personal-data.ts';
import {
  outboxContactEvents,
  outboxContentEvents,
  outboxRedirectEvents,
} from './infrastructure/outbox-content-events.ts';
import { OutboxMenuEvents } from './infrastructure/outbox-menu-events.ts';
import { menuRepositoryOf } from './infrastructure/postgres-menu-repository.ts';
import { outboxPolicyEvents, policyRepositoryOf } from './infrastructure/postgres-policies.ts';
import {
  articleRepositoryOf,
  blogRepositoryOf,
  pageRepositoryOf,
  shownContentRepositoryOf,
} from './infrastructure/postgres-pages.ts';
import { contactRepositoryOf, redirectRepositoryOf } from './infrastructure/postgres-redirects.ts';
import { FormsController } from './interface/forms.controller.ts';
import { MenusController } from './interface/menus.controller.ts';
import { PagesController } from './interface/pages.controller.ts';
import { RedirectsController } from './interface/redirects.controller.ts';
import { PoliciesController } from './interface/policies.controller.ts';

/** Creates the default menus in every new store while it is provisioned (P3.6.1). */
@Injectable()
class MenuRegistrations implements OnModuleInit {
  readonly #useCases: MenuUseCases;
  readonly #units: UnitOfWork;
  readonly #steps: ProvisioningSteps;

  constructor(
    @Inject(MENU_USE_CASES) useCases: MenuUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ProvisioningSteps) steps: ProvisioningSteps,
  ) {
    this.#useCases = useCases;
    this.#units = units;
    this.#steps = steps;
  }

  onModuleInit(): void {
    this.#steps.register({
      key: 'default-menus',
      run: (store) =>
        this.#units.run(
          { storeId: store.id, actor: { kind: 'system', task: 'provisioning' } },
          () => this.#useCases.provisionDefaults(),
        ),
    });
  }
}

function redirectDependencies(
  clock: Clock,
  ids: IdGenerator,
  units: UnitOfWork,
): RedirectDependencies {
  return {
    clock,
    ids,
    redirects: redirectRepositoryOf(units),
    events: outboxRedirectEvents(units),
  };
}

/** What both processes have: redirects of moved addresses, and the contact form's messages. */
const sharedProviders: FactoryProvider[] = [
  {
    // The catalog tells it of products and collections with a new handle.
    provide: MovedAddresses,
    inject: [CLOCK, ID_GENERATOR, UnitOfWork],
    useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
      new MovedAddresses(redirectDependencies(clock, ids, units)),
  },
  {
    provide: ContactMessages,
    inject: [CLOCK, ID_GENERATOR, UnitOfWork],
    useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
      new ContactMessages({
        clock,
        ids,
        messages: contactRepositoryOf(units),
        events: outboxContactEvents(units),
      }),
  },
];

/** Tells the media library which articles show its images (MED-003). */
@Injectable()
class ArticleImages implements OnModuleInit, MediaReferenceCounter {
  readonly #pages: PageUseCases;
  readonly #registry: MediaReferenceRegistry;

  constructor(
    @Inject(PageUseCases) pages: PageUseCases,
    @Inject(MediaReferenceRegistry) registry: MediaReferenceRegistry,
  ) {
    this.#pages = pages;
    this.#registry = registry;
  }

  onModuleInit(): void {
    this.#registry.register(this);
  }

  usesOf(mediaId: Uuid): Promise<number> {
    return this.#pages.mediaUses(mediaId);
  }

  release(mediaId: Uuid): Promise<void> {
    return this.#pages.releaseMedia(mediaId);
  }
}

/** The content module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [CustomersModule, TenancyModule, MediaModule],
  controllers: [
    MenusController,
    PoliciesController,
    PagesController,
    RedirectsController,
    FormsController,
  ],
  providers: [
    ...sharedProviders,
    ArticleImages,
    {
      provide: PageUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, MediaAccess, MovedAddresses],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        media: MediaAccess,
        addresses: MovedAddresses,
      ) =>
        new PageUseCases({
          clock,
          ids,
          pages: pageRepositoryOf(units),
          blogs: blogRepositoryOf(units),
          articles: articleRepositoryOf(units),
          richText: new DomPurifyRichTextSanitizer(),
          usableImage: async (id) => (await media.usableImages([id])).has(id),
          moved: (moves) => addresses.moved(moves),
          events: outboxContentEvents(units),
        }),
    },
    {
      provide: RedirectUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new RedirectUseCases(redirectDependencies(clock, ids, units)),
    },
    {
      // Pages and blogs as shoppers see them (P5-WP6), for the Storefront API.
      provide: ShownContent,
      inject: [CLOCK, UnitOfWork],
      useFactory: (clock: Clock, units: UnitOfWork) =>
        new ShownContent(clock, shownContentRepositoryOf(units)),
    },
    {
      provide: MENU_USE_CASES,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork): MenuUseCases =>
        new MenuUseCases({
          clock,
          ids,
          menus: menuRepositoryOf(units),
          events: new OutboxMenuEvents(units),
        }),
    },
    {
      // Menus as shoppers see them (P3-WP6), for the Storefront API.
      provide: ShownMenus,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new ShownMenus(menuRepositoryOf(units)),
    },
    MenuRegistrations,
    {
      provide: PolicyUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, StoreBusiness, StoreDirectory],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        business: StoreBusiness,
        stores: StoreDirectory,
      ) =>
        new PolicyUseCases({
          clock,
          ids,
          policies: policyRepositoryOf(units),
          richText: new DomPurifyRichTextSanitizer(),
          events: outboxPolicyEvents(units),
          business: async (storeId: Uuid) => {
            const store = await stores.publicStore(storeId);
            invariant(store !== null, `Store ${storeId} is not provisioned`);
            const { legalName, contactEmail, address } = await business.current();
            const { line1, line2, postalCode, city, region } = address;
            return {
              storeName: store.name,
              locale: store.defaultLocale,
              legalName,
              contactEmail,
              address: [line1, line2, `${postalCode} ${city}`.trim(), region]
                .filter((part) => part !== '')
                .join(', '),
            };
          },
        }),
    },
    {
      // Policies as shoppers see them (P4-WP11), for the Storefront API.
      provide: ShownPolicies,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new ShownPolicies(policyRepositoryOf(units)),
    },
  ],
  exports: [ShownMenus, ShownPolicies, ShownContent, RedirectUseCases, MovedAddresses],
})
export class ContentModule {
  constructor(
    @Inject(LaunchChecks) checks: LaunchChecks,
    @Inject(ShownPolicies) policies: ShownPolicies,
    @Inject(PersonalData) personalData: PersonalData,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    personalData.register('messages', messagePersonalData(units));
    checks.register(
      'policies',
      async () => (await policies.types()).length === POLICY_TYPES.length,
    );
  }
}

/** The content module of the worker: redirects of imported products, and messages to email. */
@Module({ providers: sharedProviders, exports: [MovedAddresses, ContactMessages] })
export class ContentWorkerModule {}
