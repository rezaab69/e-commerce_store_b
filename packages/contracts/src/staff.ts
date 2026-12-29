// Roles, staff and invitations (API design §5 and §10; IDN-004, IDN-005), and the caller's own
// account with the effective permissions in each store (`GET /admin/v1/me`).
//
// A user acts in a store with the union of two roles: the role their organization role gives in
// every store of the organization (owner → Owner, admin → Admin) and the role they hold as a
// member of the store. The members of a store are those of `store_members`; an organization
// member (role `member`) enters only the stores they are a member of.
import { z } from 'zod';

import { EmailAddress, NewPassword, UserId } from './auth.ts';
import { Entitlements, FeatureFlagValues } from './entitlements.ts';
import { typeIdSchema } from './ids.ts';
import { Agreement } from './legal.ts';
import { CUSTOM_ROLE_PERMISSIONS, PERMISSIONS, ROLE_KINDS } from './permissions.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import {
  ORGANIZATION_ROLES,
  OrganizationId,
  STORE_STATUSES,
  StoreDeletesAt,
  StoreId,
  StoreSuspendedBy,
} from './tenancy.ts';
import { listOf, pageQuery } from './list.ts';

const staffTags = ['Staff'];
const invitationTags = ['Invitations'];
const accountTags = ['Account'];

export const RoleId = typeIdSchema('role');

export const InvitationId = typeIdSchema('invitation');

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const PermissionName = z
  .enum(PERMISSIONS)
  .meta({ id: 'Permission', description: 'A `resource:action` permission of the catalog.' });

export const RoleSummary = z
  .object({
    id: RoleId,
    key: z.string().meta({
      description:
        'Stable: `owner`, `admin`, a preset such as `analyst`, or for a store’s own role its `id`.',
    }),
    name: z.string(),
  })
  .meta({ id: 'RoleSummary' });

export const Role = z
  .object({
    ...RoleSummary.shape,
    kind: z.enum(ROLE_KINDS).meta({
      description:
        '`system` for Owner and Admin, `preset` for the staff presets, `custom` for a store’s own.',
    }),
    permissions: z.array(PermissionName),
  })
  .meta({ id: 'Role' });

export const RoleList = listOf(Role).meta({
  id: 'RoleList',
  description: 'The roles members of the store can be given.',
});

export const ROLE_NAME_MAX = 60;
/** How many roles of its own a store can have. */
export const CUSTOM_ROLES_MAX = 50;

const customRole = {
  name: z.string().trim().min(1).max(ROLE_NAME_MAX),
  permissions: z
    .array(PermissionName.refine((permission) => CUSTOM_ROLE_PERMISSIONS.includes(permission)))
    .min(1)
    .max(PERMISSIONS.length)
    .meta({
      description:
        'Any but `store:transfer` and `store:close`. `store:read` is added, and reading what the ' +
        'role may change.',
    }),
};

export const CreateRoleRequest = z.object(customRole).meta({ id: 'CreateRoleRequest' });

export const UpdateRoleRequest = z
  .object(customRole)
  .partial()
  .refine((changes) => Object.values(changes).some((value) => value !== undefined), {
    error: 'Change the name or the permissions.',
  })
  .meta({ id: 'UpdateRoleRequest' });

export const Member = z
  .object({
    userId: UserId,
    name: z.string(),
    email: z.string(),
    role: RoleSummary,
    joinedAt: Timestamp,
  })
  .meta({ id: 'Member', description: 'A member of the store (`store_members`).' });

export const MemberList = listOf(Member).meta({
  id: 'MemberList',
  description: 'The members of the store, oldest first.',
});

export const UpdateMemberRequest = z.object({ roleId: RoleId }).meta({ id: 'UpdateMemberRequest' });

export const INVITATION_STATUSES = ['pending', 'expired'] as const;

export const Invitation = z
  .object({
    id: InvitationId,
    email: z.string(),
    role: RoleSummary,
    status: z.enum(INVITATION_STATUSES),
    invitedBy: z.object({ userId: UserId, name: z.string() }).nullable(),
    sentAt: Timestamp.nullable().meta({
      description: 'When the latest email went out; null until the worker has sent it.',
    }),
    expiresAt: Timestamp,
    createdAt: Timestamp,
  })
  .meta({ id: 'Invitation' });

export const InvitationList = listOf(Invitation).meta({
  id: 'InvitationList',
  description: 'Open invitations, newest first; accepted and revoked ones are not listed.',
});

export const CreateInvitationRequest = z
  .object({ email: EmailAddress, roleId: RoleId })
  .meta({ id: 'CreateInvitationRequest' });

const InvitationToken = z
  .string()
  .min(1)
  .max(200)
  .meta({ description: 'The single-use token of the invitation email’s link.' });

export const InvitationTokenRequest = z
  .object({ token: InvitationToken })
  .meta({ id: 'InvitationTokenRequest' });

export const InvitationPreview = z
  .object({
    email: z.string(),
    storeName: z.string(),
    organizationName: z.string(),
    inviterName: z.string().nullable(),
    role: RoleSummary,
    status: z.enum(INVITATION_STATUSES),
    expiresAt: Timestamp,
    hasAccount: z.boolean().meta({
      description: 'Whether the invited address has an account: sign in, or create one.',
    }),
  })
  .meta({ id: 'InvitationPreview' });

export const AcceptInvitationRequest = z
  .object({
    token: InvitationToken,
    account: z
      .object({ name: z.string().min(1).max(200), password: NewPassword })
      .optional()
      .meta({
        description:
          'Creates the account of the invited address, already verified, when it has none. ' +
          'Without it, the request must carry the session of that account.',
      }),
  })
  .meta({ id: 'AcceptInvitationRequest' });

export const InvitationAccepted = z
  .object({
    organizationId: OrganizationId,
    storeId: StoreId,
    accountCreated: z.boolean().meta({ description: 'Sign in next when an account was created.' }),
  })
  .meta({ id: 'InvitationAccepted' });

export const OrganizationMember = z
  .object({
    userId: UserId,
    name: z.string(),
    email: z.string(),
    role: z.enum(ORGANIZATION_ROLES),
    joinedAt: Timestamp,
  })
  .meta({ id: 'OrganizationMember' });

export const OrganizationMemberList = listOf(OrganizationMember).meta({
  id: 'OrganizationMemberList',
  description: 'Oldest first.',
});

export const Me = z
  .object({
    user: z.object({
      id: UserId,
      email: z.string(),
      name: z.string(),
      locale: z.string(),
      emailVerified: z.boolean(),
      hasMfa: z.boolean().meta({ description: 'Whether a second factor is set up.' }),
    }),
    organizations: z.array(
      z.object({
        id: OrganizationId,
        name: z.string(),
        role: z.enum(ORGANIZATION_ROLES),
        mfaRequired: z.boolean(),
      }),
    ),
    stores: z.array(
      z.object({
        id: StoreId,
        organizationId: OrganizationId,
        name: z.string(),
        handle: z.string(),
        status: z.enum(STORE_STATUSES),
        suspendedBy: StoreSuspendedBy,
        deletesAt: StoreDeletesAt,
        isDevelopment: z.boolean().meta({ description: 'A partner’s store to build in.' }),
        needsMfa: z.boolean().meta({
          description:
            'Its organization requires a second factor that this account lacks: everything of the ' +
            'store answers `403 mfa_enrollment_required` until one is set up.',
        }),
        role: RoleSummary.meta({
          description: 'The highest of the caller’s roles in the store.',
        }),
        permissions: z.array(PermissionName).meta({
          description: 'Everything the caller may do in the store, in catalog order.',
        }),
        entitlements: Entitlements,
        flags: FeatureFlagValues.meta({
          description: 'The feature flags, evaluated for the caller in this store.',
        }),
      }),
    ),
    support: z
      .object({
        storeId: StoreId,
        elevated: z.boolean().meta({ description: 'It may change things, not only look.' }),
        expiresAt: z.iso.datetime(),
      })
      .nullable()
      .optional()
      .meta({ description: 'Set for a visit of platform staff, which opens this store alone.' }),
    agreements: z
      .array(Agreement)
      .optional()
      .meta({
        description:
          'The legal documents the caller has still to accept, for themselves and for the ' +
          'organizations they own; `acceptAgreements` takes them as they are.',
      }),
    flags: FeatureFlagValues.meta({
      description: 'The feature flags, evaluated for the caller outside any store.',
    }),
  })
  .meta({ id: 'Me', description: 'The caller, their organizations and the stores they can open.' });

const storeParams = z.object({ storeId: StoreId });
const memberParams = z.object({ storeId: StoreId, userId: UserId });
const invitationParams = z.object({ storeId: StoreId, invitationId: InvitationId });

export const getMe = defineRoute({
  operationId: 'getMe',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/me',
  summary: 'Get my account, memberships, permissions and entitlements',
  description:
    'For the admin’s navigation: a store lists every permission the caller has there, what its ' +
    'plan allows, and the feature flags.',
  tags: accountTags,
  permission: 'account',
  responses: { 200: Me, 401: Problem },
});

export const listOrganizationMembers = defineRoute({
  operationId: 'listOrganizationMembers',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/organizations/{orgId}/members',
  summary: 'List the members of an organization',
  description: 'Owners and admins of the organization only.',
  tags: ['Organizations'],
  permission: 'account',
  params: z.object({ orgId: OrganizationId }),
  responses: { 200: OrganizationMemberList, 401: Problem, 403: Problem, 404: Problem },
});

export const listRoles = defineRoute({
  operationId: 'listRoles',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/roles',
  summary: 'List roles',
  tags: staffTags,
  permission: 'staff:manage',
  params: storeParams,
  responses: { 200: RoleList, 401: Problem, 403: Problem, 404: Problem },
});

const roleParams = z.object({ storeId: StoreId, roleId: RoleId });

const NO_MORE_THAN_ONES_OWN =
  'Nobody gives or takes what they may not do themselves: 403 with `meta.permission`.';

export const createRole = defineRoute({
  operationId: 'createRole',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/roles',
  summary: 'Create a role of the store',
  description:
    `${NO_MORE_THAN_ONES_OWN} A name that is taken is a 422 issue \`name_taken\` on \`name\`; ` +
    `with ${String(CUSTOM_ROLES_MAX)} roles, 409 with \`meta.reason\` \`role_limit\`.`,
  tags: staffTags,
  permission: 'staff:manage',
  audit: 'role.created',
  stepUp: true,
  params: storeParams,
  body: CreateRoleRequest,
  responses: { 201: Role, 401: Problem, 403: Problem, 404: Problem, 409: Problem, 422: Problem },
});

export const updateRole = defineRoute({
  operationId: 'updateRole',
  surface: 'admin',
  method: 'PATCH',
  path: '/admin/v1/stores/{storeId}/roles/{roleId}',
  summary: 'Change a role of the store',
  description:
    'Applies to everybody who has it, from their next request. The shared roles cannot be ' +
    `changed: 404. ${NO_MORE_THAN_ONES_OWN}`,
  tags: staffTags,
  permission: 'staff:manage',
  audit: 'role.updated',
  stepUp: true,
  params: roleParams,
  body: UpdateRoleRequest,
  responses: { 200: Role, 401: Problem, 403: Problem, 404: Problem, 409: Problem, 422: Problem },
});

export const deleteRole = defineRoute({
  operationId: 'deleteRole',
  surface: 'admin',
  method: 'DELETE',
  path: '/admin/v1/stores/{storeId}/roles/{roleId}',
  summary: 'Delete a role of the store',
  description:
    'One that members or open invitations have stays: 409 with `meta.reason` `role_in_use`.',
  tags: staffTags,
  permission: 'staff:manage',
  audit: 'role.deleted',
  params: roleParams,
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem, 409: Problem },
});

export const listMembers = defineRoute({
  operationId: 'listMembers',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/members',
  summary: 'List members',
  tags: staffTags,
  permission: 'staff:manage',
  params: storeParams,
  responses: { 200: MemberList, 401: Problem, 403: Problem, 404: Problem },
});

export const updateMember = defineRoute({
  operationId: 'updateMember',
  surface: 'admin',
  method: 'PATCH',
  path: '/admin/v1/stores/{storeId}/members/{userId}',
  summary: 'Change a member’s role',
  description:
    'Giving or taking the Owner role needs `store:transfer`. The last owner keeps it: 409 with ' +
    '`meta.reason` `last_owner`. An unknown role is a 422 issue `unknown_role` on `roleId`.',
  tags: staffTags,
  permission: 'staff:manage',
  audit: 'member.role_changed',
  stepUp: true,
  params: memberParams,
  body: UpdateMemberRequest,
  responses: { 200: Member, 401: Problem, 403: Problem, 404: Problem, 409: Problem, 422: Problem },
});

export const removeMember = defineRoute({
  operationId: 'removeMember',
  surface: 'admin',
  method: 'DELETE',
  path: '/admin/v1/stores/{storeId}/members/{userId}',
  summary: 'Remove a member',
  description:
    'Removing an owner needs `store:transfer`, and the last owner cannot be removed: 409 with ' +
    '`meta.reason` `last_owner`.',
  tags: staffTags,
  permission: 'staff:manage',
  audit: 'member.removed',
  params: memberParams,
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem, 409: Problem },
});

export const listInvitations = defineRoute({
  operationId: 'listInvitations',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/invitations',
  summary: 'List open invitations',
  tags: invitationTags,
  permission: 'staff:manage',
  params: storeParams,
  query: z.object({ ...pageQuery }),
  responses: { 200: InvitationList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const createInvitation = defineRoute({
  operationId: 'createInvitation',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/invitations',
  summary: 'Invite someone to the store',
  description:
    'Emails a link valid for 7 days, bound to the address. Inviting an owner needs ' +
    '`store:transfer`. An open invitation counts towards `staff.max`. 409 with `meta.reason` `already_member` when the address can already ' +
    'open the store, `invitation_open` when it has an open invitation (resend it instead).',
  tags: invitationTags,
  permission: 'staff:manage',
  audit: 'invitation.created',
  params: storeParams,
  body: CreateInvitationRequest,
  responses: {
    201: Invitation,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const resendInvitation = defineRoute({
  operationId: 'resendInvitation',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/invitations/{invitationId}/resend',
  summary: 'Resend an invitation',
  description: 'Emails a new link, valid for 7 days from now; the earlier link stops working.',
  tags: invitationTags,
  permission: 'staff:manage',
  audit: 'invitation.resent',
  params: invitationParams,
  responses: { 200: Invitation, 401: Problem, 403: Problem, 404: Problem },
});

export const revokeInvitation = defineRoute({
  operationId: 'revokeInvitation',
  surface: 'admin',
  method: 'DELETE',
  path: '/admin/v1/stores/{storeId}/invitations/{invitationId}',
  summary: 'Revoke an invitation',
  tags: invitationTags,
  permission: 'staff:manage',
  audit: 'invitation.revoked',
  params: invitationParams,
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
});

export const previewInvitation = defineRoute({
  operationId: 'previewInvitation',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/invitations/preview',
  summary: 'Look at an invitation',
  description:
    'What the acceptance page shows. The token travels in the body, never in a URL. An unknown, ' +
    'revoked or accepted invitation answers 404.',
  tags: invitationTags,
  body: InvitationTokenRequest,
  responses: { 200: InvitationPreview, 404: Problem, 422: Problem },
});

export const acceptInvitation = defineRoute({
  operationId: 'acceptInvitation',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/invitations/accept',
  summary: 'Accept an invitation',
  description:
    'Makes the invited account a member of the store with the invitation’s role. 401 without ' +
    '`account` and without a session; 403 with `meta.reason` `email_mismatch` when the session ' +
    'is another account’s; 409 with `meta.reason` `account_exists` when `account` is given for ' +
    'an address that has one, `expired` when the link is too old. `plan_limit_exceeded` when ' +
    'the plan now allows fewer people than when the invitation was sent.',
  tags: invitationTags,
  body: AcceptInvitationRequest,
  responses: {
    200: InvitationAccepted,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const STAFF_ROUTES = Object.freeze([
  getMe,
  listOrganizationMembers,
  listRoles,
  createRole,
  updateRole,
  deleteRole,
  listMembers,
  updateMember,
  removeMember,
  listInvitations,
  createInvitation,
  resendInvitation,
  revokeInvitation,
  previewInvitation,
  acceptInvitation,
] as const);
