// Staff, roles and invitations of a store, the organization's members, and the caller's own
// account with their permissions (API design §5 and §10.2; P1.4.3 to P1.4.5). The store routes run
// behind the tenant interceptor, which has checked `staff:manage`.
import { Controller, Inject, Req } from '@nestjs/common';
import {
  acceptAgreements,
  createInvitation,
  createRole,
  deleteRole,
  getMe,
  listInvitations,
  listMembers,
  listOrganizationMembers,
  listRoles,
  removeMember,
  resendInvitation,
  revokeInvitation,
  type RouteInput,
  type RouteReplyBody,
  updateMember,
  updateRole,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid, notFoundError } from '@sb/core';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { SessionAuthenticator } from '../../identity/index.ts';
import { permissionsOf } from '../application/access.ts';
import type { InvitationView } from '../application/invitations.ts';
import type { RoleRecord } from '../application/ports.ts';
import type { MemberView, StaffActor } from '../application/staff.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { roleKind } from '../domain/staff.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';
import { deletesAt, page, uuidOf } from './tenancy.controller.ts';

/** Open invitations are listed newest first; a cursor names the last one's time and id. */
const INVITATION_SORT = 'createdAt:desc';
const INVITATION_POSITION = z.tuple([z.iso.datetime(), z.uuid()]);

type RoleSummaryBody = RouteReplyBody<typeof listMembers, 200>['data'][number]['role'];
type RoleBody = RouteReplyBody<typeof listRoles, 200>['data'][number];
type MemberBody = RouteReplyBody<typeof updateMember, 200>;
type InvitationBody = RouteReplyBody<typeof createInvitation, 201>;

export function roleSummaryBody(role: RoleRecord): RoleSummaryBody {
  return { id: encodeTypeId(ID_PREFIXES.role, role.id), key: role.key, name: role.name };
}

function roleBody(role: RoleRecord): RoleBody {
  return { ...roleSummaryBody(role), kind: roleKind(role), permissions: [...permissionsOf(role)] };
}

function memberBody(member: MemberView): MemberBody {
  return {
    userId: encodeTypeId(ID_PREFIXES.user, member.userId),
    name: member.name,
    email: member.email,
    role: roleSummaryBody(member.role),
    joinedAt: member.joinedAt.toISOString(),
  };
}

function invitationBody(invitation: InvitationView): InvitationBody {
  const { invitedBy, inviterName } = invitation;
  return {
    id: encodeTypeId(ID_PREFIXES.invitation, invitation.id),
    email: invitation.email,
    role: roleSummaryBody(invitation.role),
    status: invitation.status,
    invitedBy:
      invitedBy === null || inviterName === null
        ? null
        : { userId: encodeTypeId(ID_PREFIXES.user, invitedBy), name: inviterName },
    sentAt: invitation.sentAt?.toISOString() ?? null,
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
  };
}

/** The member acting on the store; only users reach routes of a store. */
function actorOf(store: StoreContext): StaffActor {
  const { actor } = store;
  invariant(actor.kind === 'user', 'Only users act on routes of a store');
  return { userId: actor.userId, permissions: actor.permissions };
}

@Controller()
export class StaffController {
  readonly #useCases: TenancyUseCases;
  readonly #sessions: SessionAuthenticator;

  constructor(
    @Inject(TENANCY_USE_CASES) useCases: TenancyUseCases,
    sessions: SessionAuthenticator,
  ) {
    this.#useCases = useCases;
    this.#sessions = sessions;
  }

  @Endpoint(getMe)
  async getMe(@Req() request: FastifyRequest): Promise<RouteReplyBody<typeof getMe, 200>> {
    const user = orProblem(await this.#sessions.visitor(request.headers.cookie));
    const { support } = user;
    const me =
      support === null
        ? await this.#useCases.getMe.execute(user.userId)
        : await this.#useCases.getMe.visit(support.storeId);
    if (me === null) throw new AppErrorException(notFoundError('Store'));
    return {
      user: {
        id: encodeTypeId(ID_PREFIXES.user, user.userId),
        email: user.email,
        name: user.name,
        locale: user.locale,
        emailVerified: user.emailVerified,
        hasMfa: user.hasSecondFactor,
      },
      organizations: me.organizations.map((organization) => ({
        id: encodeTypeId(ID_PREFIXES.organization, organization.id),
        name: organization.name,
        role: organization.role,
        mfaRequired: organization.mfaRequired,
      })),
      stores: me.stores.map(({ store, role, permissions, entitlements, flags, mfaRequired }) => ({
        id: encodeTypeId(ID_PREFIXES.store, store.id),
        organizationId: encodeTypeId(ID_PREFIXES.organization, store.organizationId),
        name: store.name,
        handle: store.handle,
        status: store.status,
        suspendedBy: store.suspendedBy,
        deletesAt: deletesAt(store),
        isDevelopment: store.isDevelopment,
        needsMfa: mfaRequired && !user.hasSecondFactor,
        role: roleSummaryBody(role),
        permissions: [...permissions],
        entitlements,
        flags,
      })),
      support:
        support === null
          ? null
          : {
              storeId: encodeTypeId(ID_PREFIXES.store, support.storeId),
              elevated: support.elevated,
              expiresAt: support.expiresAt.toISOString(),
            },
      agreements: me.agreements.map(({ document, organizationId, version }) => ({
        document,
        version,
        organizationId:
          organizationId === null ? null : encodeTypeId(ID_PREFIXES.organization, organizationId),
      })),
      flags: me.flags,
    };
  }

  @Endpoint(acceptAgreements)
  async acceptAgreements(
    @ContractInput() { body }: RouteInput<typeof acceptAgreements>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const { userId } = orProblem(await this.#sessions.authenticate(request.headers.cookie));
    const asked = body.agreements.map(({ document, organizationId, version }) => ({
      document,
      version,
      organizationId:
        organizationId === null
          ? null
          : uuidOf(ID_PREFIXES.organization, organizationId, 'Organization'),
    }));
    const userAgent = request.headers['user-agent']?.slice(0, 512) ?? null;
    orProblem(
      await this.#useCases.acceptAgreements.execute(userId, asked, { ip: request.ip, userAgent }),
    );
  }

  @Endpoint(listOrganizationMembers)
  async listOrganizationMembers(
    @ContractInput() { params }: RouteInput<typeof listOrganizationMembers>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listOrganizationMembers, 200>> {
    const user = orProblem(await this.#sessions.authenticate(request.headers.cookie));
    const organizationId = uuidOf(ID_PREFIXES.organization, params.orgId, 'Organization');
    orProblem(await this.#useCases.admitToOrganization.execute(user, organizationId));
    const members = orProblem(
      await this.#useCases.listOrganizationMembers.execute(user.userId, organizationId),
    );
    return {
      data: members.map((member) => ({
        userId: encodeTypeId(ID_PREFIXES.user, member.userId),
        name: member.name,
        email: member.email,
        role: member.role,
        joinedAt: member.joinedAt.toISOString(),
      })),
      page,
    };
  }

  @Endpoint(listRoles)
  async listRoles(
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof listRoles, 200>> {
    const roles = await this.#useCases.listRoles.execute(store.storeId);
    return { data: roles.map(roleBody), page };
  }

  @Endpoint(createRole)
  async createRole(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createRole>,
  ): Promise<RoleBody> {
    const role = orProblem(
      await this.#useCases.createRole.execute(actorOf(store), store.storeId, body),
    );
    noteAudit({ name: role.name, permissions: role.permissions.join(', ') });
    return roleBody(role);
  }

  @Endpoint(updateRole)
  async updateRole(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof updateRole>,
  ): Promise<RoleBody> {
    const roleId = uuidOf(ID_PREFIXES.role, params.roleId, 'Role');
    const role = orProblem(
      await this.#useCases.updateRole.execute(actorOf(store), store.storeId, roleId, body),
    );
    noteAudit({ name: role.name, permissions: role.permissions.join(', ') });
    return roleBody(role);
  }

  @Endpoint(deleteRole)
  async deleteRole(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof deleteRole>,
  ): Promise<void> {
    const roleId = uuidOf(ID_PREFIXES.role, params.roleId, 'Role');
    const role = orProblem(
      await this.#useCases.deleteRole.execute(actorOf(store), store.storeId, roleId),
    );
    noteAudit({ name: role.name });
  }

  @Endpoint(listMembers)
  async listMembers(
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof listMembers, 200>> {
    const members = await this.#useCases.listMembers.execute(store.storeId);
    return { data: members.map(memberBody), page };
  }

  @Endpoint(updateMember)
  async updateMember(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof updateMember>,
  ): Promise<MemberBody> {
    const userId = uuidOf(ID_PREFIXES.user, params.userId, 'Member');
    const roleId = uuidOf(ID_PREFIXES.role, body.roleId, 'Role');
    const member = orProblem(
      await this.#useCases.changeMemberRole.execute(actorOf(store), store.storeId, userId, roleId),
    );
    noteAudit({ role: member.role.key });
    return memberBody(member);
  }

  @Endpoint(removeMember)
  async removeMember(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof removeMember>,
  ): Promise<void> {
    const userId = uuidOf(ID_PREFIXES.user, params.userId, 'Member');
    orProblem(await this.#useCases.removeMember.execute(actorOf(store), store.storeId, userId));
  }

  @Endpoint(listInvitations)
  async listInvitations(
    @CurrentStore() store: StoreContext,
    @ContractInput() { query }: RouteInput<typeof listInvitations>,
  ): Promise<RouteReplyBody<typeof listInvitations, 200>> {
    const after = orProblem(decodeCursor(query.cursor, INVITATION_SORT, INVITATION_POSITION));
    const invitations = await this.#useCases.listInvitations.execute(store.storeId, {
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: after === null ? null : { createdAt: new Date(after[0]), id: after[1] as Uuid },
    });
    const listed = pageOf(invitations, query.limit, INVITATION_SORT, (invitation) => [
      invitation.createdAt.toISOString(),
      invitation.id,
    ]);
    return { data: listed.data.map(invitationBody), page: listed.page };
  }

  @Endpoint(createInvitation)
  async createInvitation(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createInvitation>,
  ): Promise<InvitationBody> {
    const roleId = uuidOf(ID_PREFIXES.role, body.roleId, 'Role');
    const invitation = orProblem(
      await this.#useCases.createInvitation.execute(actorOf(store), store.storeId, {
        email: body.email,
        roleId,
      }),
    );
    // The role, not the address: the entry outlives the invitation (security §9).
    noteAudit({ role: invitation.role.key });
    return invitationBody(invitation);
  }

  @Endpoint(resendInvitation)
  async resendInvitation(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof resendInvitation>,
  ): Promise<InvitationBody> {
    const invitationId = uuidOf(ID_PREFIXES.invitation, params.invitationId, 'Invitation');
    return invitationBody(
      orProblem(await this.#useCases.resendInvitation.execute(store.storeId, invitationId)),
    );
  }

  @Endpoint(revokeInvitation)
  async revokeInvitation(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof revokeInvitation>,
  ): Promise<void> {
    const invitationId = uuidOf(ID_PREFIXES.invitation, params.invitationId, 'Invitation');
    orProblem(await this.#useCases.revokeInvitation.execute(store.storeId, invitationId));
  }
}
