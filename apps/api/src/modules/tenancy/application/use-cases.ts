// Every use case of the module, built once from its dependencies.
import {
  CreateAccountOrganization,
  GetOrganization,
  ListOrganizations,
  UpdateOrganization,
} from './organizations.ts';
import type { TenancyDependencies } from './ports.ts';
import {
  ChangeStoreStatus,
  CreateStore,
  GetStore,
  ListStores,
  ProvisionStore,
  ResolveStoreAccess,
  UpdateStore,
} from './stores.ts';

export interface TenancyUseCases {
  readonly createAccountOrganization: CreateAccountOrganization;
  readonly listOrganizations: ListOrganizations;
  readonly getOrganization: GetOrganization;
  readonly updateOrganization: UpdateOrganization;
  readonly createStore: CreateStore;
  readonly provisionStore: ProvisionStore;
  readonly listStores: ListStores;
  readonly resolveStoreAccess: ResolveStoreAccess;
  readonly getStore: GetStore;
  readonly updateStore: UpdateStore;
  readonly changeStoreStatus: ChangeStoreStatus;
}

export function createTenancyUseCases(deps: TenancyDependencies): TenancyUseCases {
  const provisionStore = new ProvisionStore(deps);
  return Object.freeze({
    createAccountOrganization: new CreateAccountOrganization(deps),
    listOrganizations: new ListOrganizations(deps),
    getOrganization: new GetOrganization(deps),
    updateOrganization: new UpdateOrganization(deps),
    createStore: new CreateStore(deps, provisionStore),
    provisionStore,
    listStores: new ListStores(deps),
    resolveStoreAccess: new ResolveStoreAccess(deps),
    getStore: new GetStore(deps),
    updateStore: new UpdateStore(deps),
    changeStoreStatus: new ChangeStoreStatus(deps),
  });
}
