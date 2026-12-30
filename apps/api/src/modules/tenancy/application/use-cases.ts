// Every use case of the module, built once from its dependencies.
import { CreateRole, DeleteRole, UpdateRole } from './custom-roles.ts';
import { AcceptAgreements } from './agreements.ts';
import {
  AdmitToOrganization,
  CreateAccountOrganization,
  GetOrganization,
  ListOrganizations,
  UpdateOrganization,
} from './organizations.ts';
import {
  AcceptInvitation,
  CreateInvitation,
  IssueInvitationEmail,
  ListInvitations,
  PreviewInvitation,
  ResendInvitation,
  RevokeInvitation,
} from './invitations.ts';
import { GetMe } from './me.ts';
import type { TenancyDependencies } from './ports.ts';
import { GetCheckoutSettings, UpdateCheckoutSettings } from './checkout-settings.ts';
import { GetNotificationSettings, UpdateNotificationSettings } from './notification-settings.ts';
import { GetCustomerAccounts, UpdateCustomerAccounts } from './customer-accounts.ts';
import { GetGeneralSettings, UpdateGeneralSettings } from './settings.ts';
import {
  ChangeMemberRole,
  ListMembers,
  ListOrganizationMembers,
  ListRoles,
  RemoveMember,
} from './staff.ts';
import { ChangeStoreStatus } from './store-status.ts';
import { GetInvoiceSettings, UpdateInvoiceSettings } from './invoice-settings.ts';
import { GetReviewSettings, UpdateReviewSettings } from './review-settings.ts';
import { GetTrackingSettings, UpdateTrackingSettings } from './tracking-settings.ts';
import { GetStorefrontSettings, UpdateStorefrontSettings } from './storefront-settings.ts';
import {
  CreateStore,
  GetStore,
  ListStores,
  ProvisionStore,
  ResolveStoreAccess,
  UpdateStore,
} from './stores.ts';
import { GetTaxSettings, UpdateTaxSettings } from './tax-settings.ts';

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
  readonly getGeneralSettings: GetGeneralSettings;
  readonly updateGeneralSettings: UpdateGeneralSettings;
  readonly getCustomerAccounts: GetCustomerAccounts;
  readonly updateCustomerAccounts: UpdateCustomerAccounts;
  readonly getNotificationSettings: GetNotificationSettings;
  readonly updateNotificationSettings: UpdateNotificationSettings;
  readonly getStorefrontSettings: GetStorefrontSettings;
  readonly updateStorefrontSettings: UpdateStorefrontSettings;
  readonly getInvoiceSettings: GetInvoiceSettings;
  readonly updateInvoiceSettings: UpdateInvoiceSettings;
  readonly getReviewSettings: GetReviewSettings;
  readonly updateReviewSettings: UpdateReviewSettings;
  readonly getTrackingSettings: GetTrackingSettings;
  readonly updateTrackingSettings: UpdateTrackingSettings;
  readonly getCheckoutSettings: GetCheckoutSettings;
  readonly updateCheckoutSettings: UpdateCheckoutSettings;
  readonly getTaxSettings: GetTaxSettings;
  readonly updateTaxSettings: UpdateTaxSettings;
  readonly getMe: GetMe;
  readonly acceptAgreements: AcceptAgreements;
  readonly admitToOrganization: AdmitToOrganization;
  readonly listOrganizationMembers: ListOrganizationMembers;
  readonly listRoles: ListRoles;
  readonly createRole: CreateRole;
  readonly updateRole: UpdateRole;
  readonly deleteRole: DeleteRole;
  readonly listMembers: ListMembers;
  readonly changeMemberRole: ChangeMemberRole;
  readonly removeMember: RemoveMember;
  readonly listInvitations: ListInvitations;
  readonly createInvitation: CreateInvitation;
  readonly resendInvitation: ResendInvitation;
  readonly revokeInvitation: RevokeInvitation;
  readonly previewInvitation: PreviewInvitation;
  readonly acceptInvitation: AcceptInvitation;
  readonly issueInvitationEmail: IssueInvitationEmail;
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
    getGeneralSettings: new GetGeneralSettings(deps),
    updateGeneralSettings: new UpdateGeneralSettings(deps),
    getCustomerAccounts: new GetCustomerAccounts(deps),
    updateCustomerAccounts: new UpdateCustomerAccounts(deps),
    getNotificationSettings: new GetNotificationSettings(deps),
    updateNotificationSettings: new UpdateNotificationSettings(deps),
    getStorefrontSettings: new GetStorefrontSettings(deps),
    updateStorefrontSettings: new UpdateStorefrontSettings(deps),
    getInvoiceSettings: new GetInvoiceSettings(deps),
    updateInvoiceSettings: new UpdateInvoiceSettings(deps),
    getReviewSettings: new GetReviewSettings(deps),
    updateReviewSettings: new UpdateReviewSettings(deps),
    getTrackingSettings: new GetTrackingSettings(deps),
    updateTrackingSettings: new UpdateTrackingSettings(deps),
    getCheckoutSettings: new GetCheckoutSettings(deps),
    updateCheckoutSettings: new UpdateCheckoutSettings(deps),
    getTaxSettings: new GetTaxSettings(deps),
    updateTaxSettings: new UpdateTaxSettings(deps),
    getMe: new GetMe(deps),
    acceptAgreements: new AcceptAgreements(deps),
    admitToOrganization: new AdmitToOrganization(deps),
    listOrganizationMembers: new ListOrganizationMembers(deps),
    listRoles: new ListRoles(deps),
    createRole: new CreateRole(deps),
    updateRole: new UpdateRole(deps),
    deleteRole: new DeleteRole(deps),
    listMembers: new ListMembers(deps),
    changeMemberRole: new ChangeMemberRole(deps),
    removeMember: new RemoveMember(deps),
    listInvitations: new ListInvitations(deps),
    createInvitation: new CreateInvitation(deps),
    resendInvitation: new ResendInvitation(deps),
    revokeInvitation: new RevokeInvitation(deps),
    previewInvitation: new PreviewInvitation(deps),
    acceptInvitation: new AcceptInvitation(deps),
    issueInvitationEmail: new IssueInvitationEmail(deps),
  });
}
