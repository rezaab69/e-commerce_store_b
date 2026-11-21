// The Auth API (API design §10.1). Handlers map the validated input to a use case and its result
// to the response; the session token travels only in the cookie. Bodies of these routes are never
// logged (engineering standards §4.2): the request logger records no bodies at all.
import { Controller, Inject, Req, Res } from '@nestjs/common';
import {
  listSessions,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  revokeOtherSessions,
  revokeSession,
  type RouteInput,
  type RouteReplyBody,
  signIn,
  signOut,
  signUp,
  verifyEmail,
} from '@sb/contracts';
import { type Clock, decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError } from '@sb/core';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import type { User } from '../application/ports.ts';
import type { Authenticated } from '../application/sessions.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';
import { clearedSessionCookie, readSessionToken, sessionCookie } from './session-cookie.ts';

/** Longer User-Agent headers are cut: the value is only shown to the user in their session list. */
const USER_AGENT_MAX = 512;

function userAgentOf(request: FastifyRequest): string | null {
  const value = request.headers['user-agent'];
  return value === undefined || value === '' ? null : value.slice(0, USER_AGENT_MAX);
}

function presentedToken(request: FastifyRequest): string | undefined {
  return readSessionToken(request.headers.cookie);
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
    const { user, session } = orProblem(
      await this.#useCases.signIn.execute({
        email: body.email,
        password: body.password,
        challengeToken: body.challengeToken,
        ip: request.ip,
        userAgent: userAgentOf(request),
        presentedToken: presentedToken(request),
      }),
    );
    const cookie = sessionCookie(session.token, session.expiresAt, this.#clock.now());
    void reply.header('set-cookie', cookie);
    return {
      user: authUser(user),
      session: {
        id: encodeTypeId(ID_PREFIXES.session, session.id),
        expiresAt: session.expiresAt.toISOString(),
      },
    };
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

  async #authenticate(request: FastifyRequest): Promise<Authenticated> {
    return orProblem(await this.#useCases.authenticate.execute(presentedToken(request)));
  }
}
