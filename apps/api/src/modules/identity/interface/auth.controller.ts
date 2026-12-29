// The Auth API (API design §10.1). Handlers map the validated input to a use case and its result
// to the response; the session token travels only in the cookie. Bodies of these routes are never
// logged (engineering standards §4.2): the request logger records no bodies at all.
import { Controller, Inject, Req, Res } from '@nestjs/common';
import {
  addPasskey,
  completeExternalSignIn,
  completeSignIn,
  confirmMfa,
  disableMfa,
  enrollMfa,
  enterSupportSession,
  getAccountSecurity,
  getExternalSignIn,
  listSessions,
  listSignIns,
  reauthenticate,
  removeExternalAccount,
  removePasskey,
  replaceRecoveryCodes,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  revokeOtherSessions,
  revokeSession,
  type RouteInput,
  type RouteReplyBody,
  signIn,
  signInWithPasskey,
  signOut,
  signUp,
  startExternalSignIn,
  startPasskey,
  startPasskeySignIn,
  verifyEmail,
} from '@sb/contracts';
import { type Clock, decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError } from '@sb/core';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import { MFA_REQUIRED } from '../application/outcomes.ts';
import type { StoredPasskey, User } from '../application/ports.ts';
import type { SignedIn, SignInRequest } from '../application/session-start.ts';
import type { Authenticated } from '../application/sessions.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';
import {
  clearedExternalCookie,
  clearedSessionCookie,
  deviceCookie,
  externalCookie,
  readDeviceToken,
  readExternalRequest,
  readSessionToken,
  sessionCookie,
} from './session-cookie.ts';

/** Longer User-Agent headers are cut: the value is only shown to the user in their session list. */
const USER_AGENT_MAX = 512;

function userAgentOf(request: FastifyRequest): string | null {
  const value = request.headers['user-agent'];
  return value === undefined || value === '' ? null : value.slice(0, USER_AGENT_MAX);
}

function presentedToken(request: FastifyRequest): string | undefined {
  return readSessionToken(request.headers.cookie);
}

function signInRequest(request: FastifyRequest): SignInRequest {
  return {
    ip: request.ip,
    userAgent: userAgentOf(request),
    presentedToken: presentedToken(request),
    deviceToken: readDeviceToken(request.headers.cookie),
  };
}

function authUser(user: User): RouteReplyBody<typeof signIn, 200>['user'] {
  return {
    id: encodeTypeId(ID_PREFIXES.user, user.id),
    email: user.email,
    name: user.name,
    locale: user.locale,
    emailVerified: user.emailVerifiedAt !== null,
  };
}

function passkeyBody(passkey: StoredPasskey): RouteReplyBody<typeof addPasskey, 201> {
  return {
    id: encodeTypeId(ID_PREFIXES.passkey, passkey.id),
    name: passkey.name,
    isSynced: passkey.isSynced,
    createdAt: passkey.createdAt.toISOString(),
    lastUsedAt: passkey.lastUsedAt?.toISOString() ?? null,
  };
}

@Controller()
export class AuthController {
  readonly #useCases: IdentityUseCases;
  readonly #clock: Clock;

  constructor(@Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases, @Inject(CLOCK) clock: Clock) {
    this.#useCases = useCases;
    this.#clock = clock;
  }

  @Endpoint(signUp)
  async signUp(
    @ContractInput() { body }: RouteInput<typeof signUp>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    orProblem(await this.#useCases.signUp.execute({ ...body, ip: request.ip }));
    return undefined;
  }

  @Endpoint(verifyEmail)
  async verifyEmail(
    @ContractInput() { body }: RouteInput<typeof verifyEmail>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    orProblem(await this.#useCases.verifyEmail.execute({ token: body.token, ip: request.ip }));
    return undefined;
  }

  @Endpoint(resendVerificationEmail)
  async resendVerificationEmail(
    @ContractInput() { body }: RouteInput<typeof resendVerificationEmail>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    orProblem(
      await this.#useCases.resendVerification.execute({ email: body.email, ip: request.ip }),
    );
    return undefined;
  }

  @Endpoint(signIn)
  async signIn(
    @ContractInput() { body }: RouteInput<typeof signIn>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof signIn, 200>> {
    const signedIn = await this.#useCases.signIn.execute({
      email: body.email,
      password: body.password,
      challengeToken: body.challengeToken,
      ...signInRequest(request),
    });
    return this.#signedIn(orProblem(signedIn), reply);
  }

  @Endpoint(completeSignIn)
  async completeSignIn(
    @ContractInput() { body }: RouteInput<typeof completeSignIn>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof completeSignIn, 200>> {
    const signedIn = await this.#useCases.completeSignIn.execute({
      code: body.code,
      ...signInRequest(request),
    });
    return this.#signedIn(orProblem(signedIn), reply);
  }

  @Endpoint(startPasskeySignIn)
  async startPasskeySignIn(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof startPasskeySignIn, 200>> {
    return { options: orProblem(await this.#useCases.passkeySignIn.begin(request.ip)) };
  }

  @Endpoint(signInWithPasskey)
  async signInWithPasskey(
    @ContractInput() { body }: RouteInput<typeof signInWithPasskey>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof signInWithPasskey, 200>> {
    const signedIn = await this.#useCases.passkeySignIn.complete({
      passkey: body,
      ...signInRequest(request),
    });
    return this.#signedIn(orProblem(signedIn), reply);
  }

  @Endpoint(startPasskey)
  async startPasskey(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof startPasskey, 200>> {
    const auth = await this.#authenticate(request);
    return { options: orProblem(await this.#useCases.beginPasskey.execute(auth)) };
  }

  @Endpoint(addPasskey)
  async addPasskey(
    @ContractInput() { body }: RouteInput<typeof addPasskey>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof addPasskey, 201>> {
    const auth = await this.#authenticate(request);
    return passkeyBody(orProblem(await this.#useCases.addPasskey.execute(auth, body)));
  }

  @Endpoint(removePasskey)
  async removePasskey(
    @ContractInput() { params }: RouteInput<typeof removePasskey>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    const auth = await this.#authenticate(request);
    const id = decodeTypeId(ID_PREFIXES.passkey, params.passkeyId);
    if (!id.ok) throw new AppErrorException(notFoundError('Passkey'));
    orProblem(await this.#useCases.removePasskey.execute(auth, id.value));
    return undefined;
  }

  @Endpoint(enterSupportSession)
  async enterSupportSession(
    @ContractInput() { body }: RouteInput<typeof enterSupportSession>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof enterSupportSession, 200>> {
    const { visit, token } = orProblem(
      await this.#useCases.supportVisits.enter({ code: body.code, ...signInRequest(request) }),
    );
    void reply.header('set-cookie', sessionCookie(token, visit.expiresAt, this.#clock.now()));
    return { storeId: encodeTypeId(ID_PREFIXES.store, visit.storeId) };
  }

  @Endpoint(getExternalSignIn)
  getExternalSignIn(): RouteReplyBody<typeof getExternalSignIn, 200> {
    const name = this.#useCases.externalSignIn.providerName;
    return { provider: name === null ? null : { name } };
  }

  @Endpoint(startExternalSignIn)
  async startExternalSignIn(
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof startExternalSignIn, 200>> {
    const { redirectUrl, request } = orProblem(await this.#useCases.externalSignIn.start());
    void reply.header('set-cookie', externalCookie(request));
    return { redirectUrl };
  }

  @Endpoint(completeExternalSignIn)
  async completeExternalSignIn(
    @ContractInput() { body }: RouteInput<typeof completeExternalSignIn>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof completeExternalSignIn, 200>> {
    const signedIn = await this.#useCases.externalSignIn.complete({
      ...body,
      request: readExternalRequest(request.headers.cookie),
      ...signInRequest(request),
    });
    // Whatever came of it, this visit is over.
    void reply.header('set-cookie', clearedExternalCookie());
    return this.#signedIn(orProblem(signedIn), reply);
  }

  @Endpoint(signOut)
  async signOut(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<undefined> {
    await this.#useCases.signOut.execute(presentedToken(request));
    void reply.header('set-cookie', clearedSessionCookie());
    return undefined;
  }

  @Endpoint(requestPasswordReset)
  async requestPasswordReset(
    @ContractInput() { body }: RouteInput<typeof requestPasswordReset>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    orProblem(
      await this.#useCases.requestPasswordReset.execute({ email: body.email, ip: request.ip }),
    );
    return undefined;
  }

  @Endpoint(resetPassword)
  async resetPassword(
    @ContractInput() { body }: RouteInput<typeof resetPassword>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    orProblem(await this.#useCases.resetPassword.execute({ ...body, ip: request.ip }));
    return undefined;
  }

  @Endpoint(listSessions)
  async listSessions(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listSessions, 200>> {
    const auth = await this.#authenticate(request);
    const sessions = await this.#useCases.listSessions.execute(auth);
    return {
      data: sessions.map((session) => ({
        id: encodeTypeId(ID_PREFIXES.session, session.id),
        current: session.current,
        ip: session.ip,
        userAgent: session.userAgent,
        createdAt: session.createdAt.toISOString(),
        lastSeenAt: session.lastSeenAt.toISOString(),
        expiresAt: session.expiresAt.toISOString(),
      })),
      page: { nextCursor: null, hasMore: false },
    };
  }

  @Endpoint(revokeSession)
  async revokeSession(
    @ContractInput() { params }: RouteInput<typeof revokeSession>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<undefined> {
    const auth = await this.#authenticate(request);
    const sessionId = decodeTypeId(ID_PREFIXES.session, params.sessionId);
    if (!sessionId.ok) throw new AppErrorException(notFoundError('Session'));
    const { wasCurrent } = orProblem(
      await this.#useCases.revokeSession.execute(auth, sessionId.value),
    );
    if (wasCurrent) void reply.header('set-cookie', clearedSessionCookie());
    return undefined;
  }

  @Endpoint(revokeOtherSessions)
  async revokeOtherSessions(@Req() request: FastifyRequest): Promise<undefined> {
    const auth = await this.#authenticate(request);
    await this.#useCases.revokeOtherSessions.execute(auth);
    return undefined;
  }

  @Endpoint(reauthenticate)
  async reauthenticate(
    @ContractInput() { body }: RouteInput<typeof reauthenticate>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    const auth = await this.#authenticate(request);
    orProblem(await this.#useCases.reauthenticate.execute(auth, body));
    return undefined;
  }

  @Endpoint(getAccountSecurity)
  async getAccountSecurity(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof getAccountSecurity, 200>> {
    const auth = await this.#authenticate(request);
    const security = await this.#useCases.getAccountSecurity.execute(auth);
    return {
      mfa: {
        enabledAt: security.enabledAt?.toISOString() ?? null,
        recoveryCodesLeft: security.recoveryCodesLeft,
      },
      passkeys: security.passkeys.map(passkeyBody),
      externalAccounts: security.externalAccounts.map((account) => ({
        id: encodeTypeId(ID_PREFIXES.externalAccount, account.id),
        email: account.email,
        createdAt: account.createdAt.toISOString(),
      })),
    };
  }

  @Endpoint(enrollMfa)
  async enrollMfa(@Req() request: FastifyRequest): Promise<RouteReplyBody<typeof enrollMfa, 200>> {
    const auth = await this.#authenticate(request);
    return orProblem(await this.#useCases.enrollSecondFactor.execute(auth));
  }

  @Endpoint(confirmMfa)
  async confirmMfa(
    @ContractInput() { body }: RouteInput<typeof confirmMfa>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof confirmMfa, 200>> {
    const auth = await this.#authenticate(request);
    const codes = orProblem(await this.#useCases.confirmSecondFactor.execute(auth, body.code));
    return { recoveryCodes: [...codes] };
  }

  @Endpoint(disableMfa)
  async disableMfa(@Req() request: FastifyRequest): Promise<undefined> {
    const auth = await this.#authenticate(request);
    orProblem(await this.#useCases.disableSecondFactor.execute(auth));
    return undefined;
  }

  @Endpoint(replaceRecoveryCodes)
  async replaceRecoveryCodes(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof replaceRecoveryCodes, 200>> {
    const auth = await this.#authenticate(request);
    const codes = orProblem(await this.#useCases.replaceRecoveryCodes.execute(auth));
    return { recoveryCodes: [...codes] };
  }

  @Endpoint(listSignIns)
  async listSignIns(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listSignIns, 200>> {
    const auth = await this.#authenticate(request);
    const records = await this.#useCases.listSignIns.execute(auth);
    return {
      data: records.map(({ id, outcome, method, ip, userAgent, occurredAt }) => ({
        id: encodeTypeId(ID_PREFIXES.signIn, id),
        outcome,
        method,
        ip,
        userAgent,
        occurredAt: occurredAt.toISOString(),
      })),
      page: { nextCursor: null, hasMore: false },
    };
  }

  @Endpoint(removeExternalAccount)
  async removeExternalAccount(
    @ContractInput() { params }: RouteInput<typeof removeExternalAccount>,
    @Req() request: FastifyRequest,
  ): Promise<undefined> {
    const auth = await this.#authenticate(request);
    const id = decodeTypeId(ID_PREFIXES.externalAccount, params.externalAccountId);
    if (!id.ok) throw new AppErrorException(notFoundError('External account'));
    orProblem(await this.#useCases.removeExternalAccount.execute(auth, id.value));
    return undefined;
  }

  /** The cookies of a sign-in; `mfa_required` while its second factor is awaited. */
  #signedIn(
    { user, session, device, awaitsCode }: SignedIn,
    reply: FastifyReply,
  ): RouteReplyBody<typeof signIn, 200> {
    const now = this.#clock.now();
    void reply.header('set-cookie', sessionCookie(session.token, session.expiresAt, now));
    if (awaitsCode) throw new AppErrorException(MFA_REQUIRED);
    if (device !== null) {
      void reply.header('set-cookie', deviceCookie(device.token, device.expiresAt, now));
    }
    return {
      user: authUser(user),
      session: {
        id: encodeTypeId(ID_PREFIXES.session, session.id),
        expiresAt: session.expiresAt.toISOString(),
      },
    };
  }

  async #authenticate(request: FastifyRequest): Promise<Authenticated> {
    return orProblem(await this.#useCases.authenticate.execute(presentedToken(request)));
  }
}
