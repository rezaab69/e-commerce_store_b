// Signing in to the platform console (P7.4.1). Its cookie is its own: the session of the admin opens
// nothing here, nor this one there.
import { Controller, Inject, Req, Res } from '@nestjs/common';
import {
  completeConsoleExternalSignIn,
  completeConsoleSignIn,
  CONSOLE_COOKIE,
  getConsoleSession,
  getConsoleSignInProvider,
  type RouteInput,
  type RouteReplyBody,
  signInToConsole,
  signOutOfConsole,
  startConsoleExternalSignIn,
} from '@sb/contracts';
import { type Clock, encodeTypeId, ID_PREFIXES } from '@sb/core';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import {
  clearedCookie,
  clearedExternalCookie,
  ConsoleIdentity,
  cookieOf,
  externalCookie,
  readCookie,
  readExternalRequest,
  type StaffAccount,
} from '../../identity/index.ts';
import type {
  GrantedSession,
  SignedInStaff,
  StaffSessions,
} from '../application/staff-sessions.ts';
import { STAFF_SESSIONS } from '../platform.tokens.ts';

const USER_AGENT_MAX = 512;

function visitorOf(request: FastifyRequest): { ip: string; userAgent: string | null } {
  return {
    ip: request.ip,
    userAgent: request.headers['user-agent']?.slice(0, USER_AGENT_MAX) ?? null,
  };
}

const tokenOf = ({ headers }: FastifyRequest): string | undefined =>
  readCookie(headers.cookie, CONSOLE_COOKIE);

function sessionView({
  account,
  expiresAt,
  role,
}: SignedInStaff<StaffAccount>): RouteReplyBody<typeof getConsoleSession, 200> {
  const { email, id, locale, name } = account;
  return {
    user: {
      id: encodeTypeId(ID_PREFIXES.user, id),
      email,
      name,
      locale,
      emailVerified: true,
    },
    role,
    expiresAt: expiresAt.toISOString(),
  };
}

@Controller()
export class ConsoleSessionController {
  readonly #identity: ConsoleIdentity;
  readonly #sessions: StaffSessions<StaffAccount>;
  readonly #clock: Clock;

  constructor(
    @Inject(ConsoleIdentity) identity: ConsoleIdentity,
    @Inject(STAFF_SESSIONS) sessions: StaffSessions<StaffAccount>,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#identity = identity;
    this.#sessions = sessions;
    this.#clock = clock;
  }

  @Endpoint(signInToConsole)
  async signIn(
    @ContractInput() { body }: RouteInput<typeof signInToConsole>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const visitor = visitorOf(request);
    const account = orProblem(await this.#identity.checkPassword({ ...body, ...visitor }));
    const begun = orProblem(await this.#sessions.begin(account.id, visitor));
    void reply.header('set-cookie', this.#cookie(begun));
  }

  @Endpoint(completeConsoleSignIn)
  async complete(
    @ContractInput() { body }: RouteInput<typeof completeConsoleSignIn>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof completeConsoleSignIn, 200>> {
    const granted = orProblem(
      await this.#sessions.complete(tokenOf(request), body.code, visitorOf(request)),
    );
    void reply.header('set-cookie', this.#cookie(granted));
    return sessionView(granted);
  }

  @Endpoint(getConsoleSignInProvider)
  provider(): RouteReplyBody<typeof getConsoleSignInProvider, 200> {
    const name = this.#identity.providerName;
    return { provider: name === null ? null : { name } };
  }

  @Endpoint(startConsoleExternalSignIn)
  async startExternal(
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RouteReplyBody<typeof startConsoleExternalSignIn, 200>> {
    const { redirectUrl, request } = orProblem(await this.#identity.startExternal());
    void reply.header('set-cookie', externalCookie(request));
    return { redirectUrl };
  }

  @Endpoint(completeConsoleExternalSignIn)
  async completeExternal(
    @ContractInput() { body }: RouteInput<typeof completeConsoleExternalSignIn>,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const visitor = visitorOf(request);
    const account = orProblem(
      await this.#identity.completeExternal({
        ...body,
        request: readExternalRequest(request.headers.cookie),
        ip: visitor.ip,
      }),
    );
    const begun = orProblem(await this.#sessions.begin(account.id, visitor));
    void reply.header('set-cookie', [clearedExternalCookie(), this.#cookie(begun)]);
  }

  @Endpoint(getConsoleSession)
  async session(
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof getConsoleSession, 200>> {
    return sessionView(orProblem(await this.#sessions.resolve(tokenOf(request))));
  }

  @Endpoint(signOutOfConsole)
  async signOut(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.#sessions.signOut(tokenOf(request));
    void reply.header('set-cookie', clearedCookie(CONSOLE_COOKIE));
  }

  #cookie({ expiresAt, token }: GrantedSession): string {
    return cookieOf(CONSOLE_COOKIE, token, expiresAt, this.#clock.now());
  }
}
