// Invitations to join a store (IDN-004; security §5.1; P1.4.3). Staff managers invite an address
// with a role; the worker emails a link whose token is created when it sends, so no secret
// travels through the queue and resending retires the earlier link. The link is valid for 7 days
// from the latest sending, single use, and bound to the address: an existing account accepts it
// signed in as that address; a new one is created by the acceptance, already verified.
import { type AppError, appError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { checkInvitationRole, invitationExpiry, invitationState } from '../domain/staff.ts';
import { effectiveAccess, permissionsOf } from './access.ts';
import type {
  InvitationPage,
  InvitationRecord,
  RoleRecord,
  TenancyDependencies,
  TenancyRepositories,
} from './ports.ts';
import { beyondActor, refusal, type StaffActor, UNKNOWN_ROLE } from './staff.ts';

const INVITATION_NOT_FOUND = notFoundError('Invitation');

const ALREADY_MEMBER = appError('conflict', 'This address can already open the store.', {
  meta: { reason: 'already_member' },
});

const INVITATION_OPEN = appError(
  'conflict',
  'This address has an open invitation to the store. Resend it instead.',
  { meta: { reason: 'invitation_open' } },
);

const INVITATION_EXPIRED = appError('conflict', 'This invitation has expired. Ask for a new one.', {
  meta: { reason: 'expired' },
});

const EMAIL_MISMATCH = appError(
  'forbidden',
  'This invitation was sent to another address. Sign in with that address to accept it.',
  { meta: { reason: 'email_mismatch' } },
);

const SIGN_IN_TO_ACCEPT = appError(
  'unauthenticated',
  'Sign in, or create an account, to accept the invitation.',
);

/** An open invitation as the admin lists it. */
export interface InvitationView extends InvitationRecord {
  readonly role: RoleRecord;
  readonly status: 'pending' | 'expired';
  readonly inviterName: string | null;
}

export interface InvitationPreviewView {
  readonly email: string;
  readonly storeName: string;
  readonly organizationName: string;
  readonly inviterName: string | null;
  readonly role: RoleRecord;
  readonly status: 'pending' | 'expired';
  readonly expiresAt: Date;
  readonly hasAccount: boolean;
}

export interface AcceptedInvitation {
  readonly organizationId: Uuid;
  readonly storeId: Uuid;
  readonly accountCreated: boolean;
}

function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The open invitations among `found`, with their role and inviter, for the admin. */
async function views(
  deps: TenancyDependencies,
  found: readonly InvitationRecord[],
  roles: readonly RoleRecord[],
): Promise<InvitationView[]> {
  const now = deps.clock.now();
  const inviters = await deps.accounts.byIds(
    found.flatMap(({ invitedBy }) => (invitedBy === null ? [] : [invitedBy])),
  );
  return found.flatMap((invitation) => {
    const role = roles.find(({ id }) => id === invitation.roleId);
    const status = invitationState(invitation, now);
    if (role === undefined || (status !== 'pending' && status !== 'expired')) return [];
    const inviter = invitation.invitedBy === null ? undefined : inviters.get(invitation.invitedBy);
    return [{ ...invitation, role, status, inviterName: inviter?.name ?? null }];
  });
}

async function viewOf(
  deps: TenancyDependencies,
  invitation: InvitationRecord,
  roles: readonly RoleRecord[],
): Promise<Result<InvitationView, AppError>> {
  const [view] = await views(deps, [invitation], roles);
  return view === undefined ? { ok: false, error: INVITATION_NOT_FOUND } : ok(view);
}

export class ListInvitations {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** One page of the store's open invitations, newest first. */
  async execute(storeId: Uuid, page: InvitationPage): Promise<readonly InvitationView[]> {
    const [found, roles] = await this.#deps.store.transaction(
      async ({ invitations, roles: roleRepository }) =>
        [
          await invitations.listOpen(storeId, page),
          await roleRepository.listAssignable(storeId),
        ] as const,
    );
    return views(this.#deps, found, roles);
  }
}

export class CreateInvitation {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  async execute(
    actor: StaffActor,
    storeId: Uuid,
    input: { readonly email: string; readonly roleId: Uuid },
  ): Promise<Result<InvitationView, AppError>> {
    const { store, clock, ids, accounts, invitationEmails, entitlements } = this.#deps;
    const email = input.email.trim();
    const existing = await accounts.byEmail(email);
    const now = clock.now();
    const created = await store.transaction(
      async (repositories): Promise<Result<[InvitationRecord, RoleRecord[]], AppError>> => {
        const { roles, stores, invitations, storeMembers } = repositories;
        const found = await stores.find(storeId);
        if (found === null) return { ok: false, error: notFoundError('Store') };
        await roles.lock(storeId);
        const role = await roles.findAssignable(storeId, input.roleId);
        if (role === null) return { ok: false, error: UNKNOWN_ROLE };
        const refused = checkInvitationRole(actor.permissions, role.key);
        if (refused !== null) return { ok: false, error: refusal(refused) };
        const over = beyondActor(actor, permissionsOf(role));
        if (over !== null) return { ok: false, error: over };
        if (existing !== null && (await canEnter(repositories, storeId, existing.id))) {
          return { ok: false, error: ALREADY_MEMBER };
        }
        // An open invitation holds a place, so that accepting it does not pass the plan's limit.
        const staff = (await storeMembers.count(storeId)) + (await invitations.countOpen(storeId));
        const room = await entitlements.assertWithinLimit(storeId, 'staff.max', staff);
        if (!room.ok) return room;
        const invitation: InvitationRecord = {
          id: ids.next(),
          organizationId: found.organizationId,
          storeId,
          email,
          roleId: role.id,
          invitedBy: actor.userId,
          sentAt: null,
          expiresAt: invitationExpiry(now),
          acceptedAt: null,
          revokedAt: null,
          createdAt: now,
        };
        if ((await invitations.insert(invitation)) === 'open_exists') {
          return { ok: false, error: INVITATION_OPEN };
        }
        return ok([invitation, [role]]);
      },
    );
    if (!created.ok) return created;
    const [invitation, roles] = created.value;
    await invitationEmails.request(invitation.id);
    return viewOf(this.#deps, invitation, roles);
  }
}

/** Whether the user can already open the store, through its organization or as a member. */
async function canEnter(
  { members, roles }: TenancyRepositories,
  storeId: Uuid,
  userId: Uuid,
): Promise<boolean> {
  const membership = await members.membershipIn(storeId, userId);
  if (membership === null) return false;
  const shared = await roles.listShared();
  return effectiveAccess(membership.organizationRole, membership.storeRole, shared) !== null;
}

export class ResendInvitation {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** A new link, valid for 7 days from now; the worker retires the earlier one when it sends. */
  async execute(storeId: Uuid, invitationId: Uuid): Promise<Result<InvitationView, AppError>> {
    const now = this.#deps.clock.now();
    const renewed = await this.#deps.store.transaction(
      async ({
        invitations,
        roles,
      }): Promise<Result<[InvitationRecord, RoleRecord[]], AppError>> => {
        const found = await invitations.find(storeId, invitationId);
        const expiresAt = invitationExpiry(now);
        if (found === null || !(await invitations.renew(found.id, expiresAt, now))) {
          return { ok: false, error: INVITATION_NOT_FOUND };
        }
        return ok([{ ...found, expiresAt }, [...(await roles.listAssignable(storeId))]]);
      },
    );
    if (!renewed.ok) return renewed;
    const [invitation, roles] = renewed.value;
    await this.#deps.invitationEmails.request(invitation.id);
    return viewOf(this.#deps, invitation, roles);
  }
}

export class RevokeInvitation {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(storeId: Uuid, invitationId: Uuid): Promise<Result<void, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ invitations }) => {
      const found = await invitations.find(storeId, invitationId);
      if (found === null || !(await invitations.revoke(found.id, now))) {
        return { ok: false, error: INVITATION_NOT_FOUND };
      }
      return ok(undefined);
    });
  }
}

export class PreviewInvitation {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** What the acceptance page shows; unknown, accepted and revoked invitations are not found. */
  async execute(token: string): Promise<Result<InvitationPreviewView, AppError>> {
    const { store, tokens, clock, accounts } = this.#deps;
    const now = clock.now();
    const found = await store.transaction(async ({ invitations, stores, organizations, roles }) => {
      const invitation = await invitations.findByTokenHash(tokens.hash(token));
      if (invitation === null) return null;
      const status = invitationState(invitation, now);
      if (status !== 'pending' && status !== 'expired') return null;
      const role = await roles.findAssignable(invitation.storeId, invitation.roleId);
      const target = await stores.find(invitation.storeId);
      const organization = await organizations.find(invitation.organizationId);
      if (role === null || target === null || organization === null) return null;
      return {
        invitation,
        status,
        role,
        storeName: target.name,
        organizationName: organization.name,
      };
    });
    if (found === null) return { ok: false, error: INVITATION_NOT_FOUND };
    const { invitation } = found;
    const inviter =
      invitation.invitedBy === null
        ? undefined
        : (await accounts.byIds([invitation.invitedBy])).get(invitation.invitedBy);
    return ok({
      email: invitation.email,
      storeName: found.storeName,
      organizationName: found.organizationName,
      inviterName: inviter?.name ?? null,
      role: found.role,
      status: found.status,
      expiresAt: invitation.expiresAt,
      hasAccount: (await accounts.byEmail(invitation.email)) !== null,
    });
  }
}

export interface AcceptInvitationInput {
  readonly token: string;
  /** The account of the request's session, if it has one. */
  readonly signedIn: { readonly userId: Uuid; readonly email: string } | null;
  /** The account to create for the invited address, when the request has no session. */
  readonly account?: { readonly name: string; readonly password: string } | undefined;
}

export class AcceptInvitation {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  async execute(input: AcceptInvitationInput): Promise<Result<AcceptedInvitation, AppError>> {
    const { store, tokens, clock, accounts } = this.#deps;
    const tokenHash = tokens.hash(input.token);
    const open = await this.#open(tokenHash, clock.now());
    if (!open.ok) return open;
    const invitation = open.value;
    // The plan may allow fewer people than when the invitation was sent. Asked before an account
    // is made for nothing.
    const members = await store.transaction(({ storeMembers }) =>
      storeMembers.count(invitation.storeId),
    );
    const room = await this.#deps.entitlements.assertWithinLimit(
      invitation.storeId,
      'staff.max',
      members,
    );
    if (!room.ok) return room;
    let userId: Uuid;
    let accountCreated = false;
    if (input.signedIn !== null) {
      if (!sameAddress(input.signedIn.email, invitation.email)) {
        return { ok: false, error: EMAIL_MISMATCH };
      }
      ({ userId } = input.signedIn);
    } else if (input.account === undefined) {
      return { ok: false, error: SIGN_IN_TO_ACCEPT };
    } else {
      const registered = await accounts.registerInvited({
        email: invitation.email,
        name: input.account.name,
        password: input.account.password,
      });
      if (!registered.ok) return registered;
      ({ userId } = registered.value);
      accountCreated = true;
    }
    const now = clock.now();
    return store.transaction(async ({ invitations, members, roles, storeMembers, audit }) => {
      await roles.lock(invitation.storeId);
      const current = await invitations.findByTokenHash(tokenHash);
      if (current?.id !== invitation.id) {
        return { ok: false, error: INVITATION_NOT_FOUND };
      }
      if (invitationState(current, now) === 'expired') {
        return { ok: false, error: INVITATION_EXPIRED };
      }
      if (!(await invitations.accept(current.id, userId, now))) {
        return { ok: false, error: INVITATION_NOT_FOUND };
      }
      await members.addIfAbsent({
        organizationId: current.organizationId,
        userId,
        role: 'member',
        now,
      });
      // A member already keeps their role: the invitation adds access, never takes it away.
      await storeMembers.addIfAbsent({
        storeId: current.storeId,
        userId,
        roleId: current.roleId,
        now,
      });
      await audit.record({
        action: 'invitation.accepted',
        userId,
        organizationId: current.organizationId,
        storeId: current.storeId,
        resourceId: current.id,
        occurredAt: now,
      });
      return ok({
        organizationId: current.organizationId,
        storeId: current.storeId,
        accountCreated,
      });
    });
  }

  async #open(tokenHash: string, now: Date): Promise<Result<InvitationRecord, AppError>> {
    const invitation = await this.#deps.store.transaction(({ invitations }) =>
      invitations.findByTokenHash(tokenHash),
    );
    const state = invitation === null ? null : invitationState(invitation, now);
    if (invitation === null || state === 'accepted' || state === 'revoked') {
      return { ok: false, error: INVITATION_NOT_FOUND };
    }
    return state === 'expired' ? { ok: false, error: INVITATION_EXPIRED } : ok(invitation);
  }
}

export class IssueInvitationEmail {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /**
   * For the worker: gives the invitation a new link and emails it. The token is committed before
   * the email is sent: no transaction stays open across the network call. `skipped` when the
   * invitation is no longer pending.
   */
  async execute(invitationId: Uuid): Promise<'sent' | 'skipped'> {
    const { store, tokens, clock, accounts, links, invitationSender } = this.#deps;
    const now = clock.now();
    const secret = tokens.create();
    const prepared = await store.transaction(async ({ invitations, stores }) => {
      const invitation = await invitations.findById(invitationId);
      if (invitation === null || invitationState(invitation, now) !== 'pending') return null;
      const target = await stores.find(invitation.storeId);
      if (target === null || !(await invitations.setToken(invitation.id, secret.hash, now))) {
        return null;
      }
      return { invitation, storeName: target.name };
    });
    if (prepared === null) return 'skipped';
    const { invitation, storeName } = prepared;
    const inviter =
      invitation.invitedBy === null
        ? undefined
        : (await accounts.byIds([invitation.invitedBy])).get(invitation.invitedBy);
    await invitationSender.send({
      to: invitation.email,
      storeName,
      inviterName: inviter?.name ?? null,
      locale: inviter?.locale ?? '',
      link: links.acceptInvitation(secret.token),
    });
    return 'sent';
  }
}
