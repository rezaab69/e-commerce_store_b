import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import {
  CatalogModule,
  CatalogVariants,
  CatalogWorkerModule,
  CollectionStockRegistry,
  VariantListenerRegistry,
} from '../catalog/index.ts';
import { ProvisioningSteps, TenancyModule } from '../tenancy/index.ts';
import { InventoryAvailability } from './application/availability.ts';
import { createInventoryUseCases, type InventoryUseCases } from './application/inventory.ts';
import { OutboxLevelEvents } from './infrastructure/inventory-adapters.ts';
import { inventoryRepositoryOf } from './infrastructure/postgres-inventory-repository.ts';
import { InventoryController } from './interface/inventory.controller.ts';
import { INVENTORY_USE_CASES } from './inventory.tokens.ts';

const useCasesProvider = {
  provide: INVENTORY_USE_CASES,
  inject: [CLOCK, ID_GENERATOR, UnitOfWork, CatalogVariants],
  useFactory: (
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    variants: CatalogVariants,
  ): InventoryUseCases =>
    createInventoryUseCases({
      clock,
      ids,
      inventory: inventoryRepositoryOf(units),
      variants,
      events: new OutboxLevelEvents(units),
    }),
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

  constructor(
    @Inject(INVENTORY_USE_CASES) useCases: InventoryUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ProvisioningSteps) steps: ProvisioningSteps,
    @Inject(VariantListenerRegistry) listeners: VariantListenerRegistry,
  ) {
    this.#useCases = useCases;
    this.#units = units;
    this.#steps = steps;
    this.#listeners = listeners;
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
  }
}

/** The inventory module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [TenancyModule, CatalogModule],
  controllers: [InventoryController],
  providers: [useCasesProvider, InventoryRegistrations],
})
export class InventoryModule {}

/** Gives the catalog's collection rules the stock of variants (CAT-005). */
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

/** The inventory module of the worker: the stock that automated collections match on. */
@Module({
  imports: [CatalogWorkerModule],
  providers: [
    useCasesProvider,
    CollectionStockProvision,
    {
      // Whether variants can be bought, for the search index (P2-WP5).
      provide: InventoryAvailability,
      inject: [CatalogVariants, UnitOfWork],
      useFactory: (variants: CatalogVariants, units: UnitOfWork) =>
        new InventoryAvailability(variants, inventoryRepositoryOf(units)),
    },
  ],
  exports: [InventoryAvailability],
})
export class InventoryWorkerModule {}
