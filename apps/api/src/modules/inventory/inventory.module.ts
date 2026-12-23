import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import {
  CatalogModule,
  CatalogVariants,
  CatalogWorkerModule,
  CollectionStockRegistry,
  StockedVariantsRegistry,
  VariantListenerRegistry,
} from '../catalog/index.ts';
import { ProvisioningSteps, TenancyModule } from '../tenancy/index.ts';
import { InventoryAvailability } from './application/availability.ts';
import { InventoryTransfer } from './application/inventory-transfer.ts';
import { createInventoryUseCases, type InventoryUseCases } from './application/inventory.ts';
import type { InventoryDependencies } from './application/ports.ts';
import { InventoryReservations } from './application/reservations.ts';
import { OutboxLevelEvents } from './infrastructure/inventory-adapters.ts';
import {
  inventoryRepositoryOf,
  stockedVariants,
} from './infrastructure/postgres-inventory-repository.ts';
import { InventoryController } from './interface/inventory.controller.ts';
import { INVENTORY_USE_CASES } from './inventory.tokens.ts';

const INVENTORY_DEPENDENCIES = Symbol('INVENTORY_DEPENDENCIES');

const dependenciesProvider = {
  provide: INVENTORY_DEPENDENCIES,
  inject: [CLOCK, ID_GENERATOR, UnitOfWork, CatalogVariants],
  useFactory: (
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    variants: CatalogVariants,
  ): InventoryDependencies => ({
    clock,
    ids,
    inventory: inventoryRepositoryOf(units),
    variants,
    events: new OutboxLevelEvents(units),
  }),
};

/** Whether variants can be bought: for the search index (P2-WP5) and the Storefront API (P3-WP3). */
const availabilityProvider = {
  provide: InventoryAvailability,
  inject: [CatalogVariants, UnitOfWork],
  useFactory: (variants: CatalogVariants, units: UnitOfWork) =>
    new InventoryAvailability(variants, inventoryRepositoryOf(units)),
};

/** Stock held by payments and taken by orders, for the checkout (P4-WP7). */
const reservationsProvider = {
  provide: InventoryReservations,
  inject: [INVENTORY_DEPENDENCIES],
  useFactory: (deps: InventoryDependencies) => new InventoryReservations(deps),
};

const useCasesProvider = {
  provide: INVENTORY_USE_CASES,
  inject: [INVENTORY_DEPENDENCIES],
  useFactory: createInventoryUseCases,
};

/**
 * Every new store gets its default location while it is provisioned (P2.3.1), and every variant
 * the catalog saves gets a level there, in the save's unit of work.
 */
@Injectable()
class InventoryRegistrations implements OnModuleInit {
  readonly #useCases: InventoryUseCases;
  readonly #units: UnitOfWork;
  readonly #steps: ProvisioningSteps;
  readonly #listeners: VariantListenerRegistry;
  readonly #stocked: StockedVariantsRegistry;

  constructor(
    @Inject(INVENTORY_USE_CASES) useCases: InventoryUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ProvisioningSteps) steps: ProvisioningSteps,
    @Inject(VariantListenerRegistry) listeners: VariantListenerRegistry,
    @Inject(StockedVariantsRegistry) stocked: StockedVariantsRegistry,
  ) {
    this.#useCases = useCases;
    this.#units = units;
    this.#steps = steps;
    this.#listeners = listeners;
    this.#stocked = stocked;
  }

  onModuleInit(): void {
    this.#steps.register({
      key: 'default-location',
      run: (store) =>
        this.#units.run(
          { storeId: store.id, actor: { kind: 'system', task: 'provisioning' } },
          () => this.#useCases.provisionDefaultLocation.execute(),
        ),
    });
    this.#listeners.register(this.#useCases.variantsSaved);
    // The product list's stock filter (CAT-006).
    this.#stocked.provide(stockedVariants);
  }
}

/** Gives the catalog's collection rules the stock of variants (CAT-005): in the worker
 * for matching, in the API for the rule builder's preview (P2.6.3). */
@Injectable()
class CollectionStockProvision implements OnModuleInit {
  readonly #useCases: InventoryUseCases;
  readonly #registry: CollectionStockRegistry;

  constructor(
    @Inject(INVENTORY_USE_CASES) useCases: InventoryUseCases,
    @Inject(CollectionStockRegistry) registry: CollectionStockRegistry,
  ) {
    this.#useCases = useCases;
    this.#registry = registry;
  }

  onModuleInit(): void {
    this.#registry.provide(this.#useCases.availableStock);
  }
}

/** The inventory module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [TenancyModule, CatalogModule],
  controllers: [InventoryController],
  providers: [
    dependenciesProvider,
    useCasesProvider,
    availabilityProvider,
    reservationsProvider,
    InventoryRegistrations,
    CollectionStockProvision,
  ],
  exports: [InventoryAvailability, InventoryReservations],
})
export class InventoryModule {}

/**
 * Variants the catalog saves in the worker, as imports do (P2-WP7), get their levels too, and the
 * product export's stock filter works there.
 */
@Injectable()
class WorkerVariantRegistrations implements OnModuleInit {
  readonly #useCases: InventoryUseCases;
  readonly #listeners: VariantListenerRegistry;
  readonly #stocked: StockedVariantsRegistry;

  constructor(
    @Inject(INVENTORY_USE_CASES) useCases: InventoryUseCases,
    @Inject(VariantListenerRegistry) listeners: VariantListenerRegistry,
    @Inject(StockedVariantsRegistry) stocked: StockedVariantsRegistry,
  ) {
    this.#useCases = useCases;
    this.#listeners = listeners;
    this.#stocked = stocked;
  }

  onModuleInit(): void {
    this.#listeners.register(this.#useCases.variantsSaved);
    this.#stocked.provide(stockedVariants);
  }
}

/**
 * The inventory module of the worker: the stock that automated collections match on, and the
 * inventory of imports and exports (`InventoryTransfer`, P2-WP7).
 */
@Module({
  imports: [CatalogWorkerModule],
  providers: [
    dependenciesProvider,
    useCasesProvider,
    CollectionStockProvision,
    WorkerVariantRegistrations,
    {
      provide: InventoryTransfer,
      inject: [INVENTORY_DEPENDENCIES, INVENTORY_USE_CASES],
      useFactory: (deps: InventoryDependencies, useCases: InventoryUseCases) =>
        new InventoryTransfer(deps, useCases),
    },
    availabilityProvider,
    reservationsProvider,
  ],
  exports: [InventoryAvailability, InventoryReservations, InventoryTransfer],
})
export class InventoryWorkerModule {}
