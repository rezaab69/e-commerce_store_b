// Binds controller methods to route contracts (API design §3; tech stack §3.2). One decorator sets
// the route and its success status; a global interceptor validates the request against the
// contract before the handler runs and serializes the handler's result through the contract's
// response schema, so undeclared fields never leave the API.
//
// The same interceptor is the tenant interceptor (system architecture §7.3; P1.3.1). For a route
// under `/admin/v1/stores/{storeId}` it first decides whether the caller, a person or a program with
// an API token, may act on the store: no session and no token answers 401, and a store that does not exist or that the caller is not a member of
// answers 404, before the input is even validated, so a stranger learns nothing about the store
// (P1.3.6). A member whose role lacks the route's permission gets 403 (API design §5; P1.4.2),
// also before validation: the default is deny. The handler then runs in a unit of work of the
// store (`withStore`), with the store context available through `@CurrentStore()`; the unit
// commits after the response is built. A route whose handler calls another system declares
// `opensUnits` and opens its units itself, as no transaction stays open across a network call.
//
// It also applies API design §6.2: a request's `Idempotency-Key` is claimed before the handler
// runs, and its response stored after (in the store's unit of work) or the claim released; a
// retry gets the stored response. A versioned resource's response carries its `ETag`; a change to
// one receives `If-Match` as `expectedVersion`, and a `versionConflict` becomes 412.
//
// A route of the Platform API is admitted by the console's session and the role of its staff member
// (security §13; `StaffAccess`), who is `@CurrentStaff()`. What it reads is recorded here before it is
// answered; a change is recorded by its use case, in the transaction of the change.
//
// A route of the Storefront API is admitted by its credential instead (`StorefrontAccess`), and
// gets `@CurrentStorefront()`. It opens its units of work itself: some of its reads ask the search
// engine in between, and no transaction stays open across a network call. Its handler returns
// `cacheable(body, …)`, from which the response gets its `ETag`, cache headers and 304.
import {
  applyDecorators,
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  HttpCode,
  Inject,
  Injectable,
  type NestInterceptor,
  Optional,
  RequestMapping,
  RequestMethod,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CART_TOKEN_HEADER,
  CUSTOMER_TOKEN_HEADER,
  ETAG_HEADER,
  etagOf,
  type HttpMethod,
  type HttpStatus,
  idempotencyOf,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IF_MATCH_HEADER,
  IF_NONE_MATCH_HEADER,
  isPermission,
  parseRouteInput,
  type RouteContract,
  type RouteReplyBody,
  serializeResponse,
  storeScopeOf,
} from '@sb/contracts';
import {
  type Clock,
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  notFoundError,
  type Uuid,
} from '@sb/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { defer, lastValueFrom, type Observable } from 'rxjs';

import type { AuditActor, AuditSummary } from '../audit/audit-log.ts';
import { collectAuditNotes } from '../audit/audit-notes.ts';
import { PlatformAuditTrail } from '../audit/platform-audit-trail.ts';
import { StoreAuditTrail } from '../audit/store-audit-trail.ts';
import { annotateCorrelation } from '../correlation.ts';
import { UnitOfWork } from '../database/unit-of-work.ts';
import {
  permissionDenied,
  permits,
  recordedActor,
  type StoreAccess,
  type StoreContext,
} from '../tenant/store-context.ts';
import {
  mayCall,
  roleDenied,
  type StaffAccess,
  staffActor,
  type StaffContext,
} from '../tenant/staff-context.ts';
import type { StorefrontAccess, StorefrontCaller } from '../tenant/storefront-context.ts';
import {
  CLOCK,
  IDEMPOTENCY_STORE,
  STAFF_ACCESS,
  STORE_ACCESS,
  STOREFRONT_ACCESS,
} from '../tokens.ts';
import {
  type Cacheable,
  cachingHeaders,
  contentEtag,
  isCacheable,
  matchesEtag,
} from './cacheable.ts';
import { VersionConflictException, versionConflictProblem, versionOf } from './concurrency.ts';
import {
  decideOnRecord,
  idempotencyKeyOf,
  idempotencyScopeOf,
  type IdempotencyStore,
  requestHashOf,
} from './idempotency.ts';
import { AppErrorException, orProblem } from './problem-filter.ts';
import { sessionTokenOf } from './session-token.ts';

const ROUTE_CONTRACT = Symbol('sb:route-contract');
const OPENS_UNITS = Symbol('sb:opens-units');

const NEST_METHODS: Readonly<Record<HttpMethod, RequestMethod>> = {
  GET: RequestMethod.GET,
  POST: RequestMethod.POST,
  PUT: RequestMethod.PUT,
  PATCH: RequestMethod.PATCH,
  DELETE: RequestMethod.DELETE,
};

/** The validated input of each request, for `@ContractInput()`. */
const inputs = new WeakMap<FastifyRequest, unknown>();

/** The store context of each request to a store route, for `@CurrentStore()`. */
const stores = new WeakMap<FastifyRequest, StoreContext>();

/** The staff member of each request to the Platform API, for `@CurrentStaff()`. */
const staffMembers = new WeakMap<FastifyRequest, StaffContext>();

/** The caller of each request to the Storefront API, for `@CurrentStorefront()`. */
const callers = new WeakMap<FastifyRequest, StorefrontCaller>();

/** `/stores/{storeId}` → `/stores/:storeId`, the path syntax of the router. */
export function toRouterPath(path: string): string {
  return path.replaceAll(/\{([^}]+)\}/g, ':$1');
}

/**
 * Makes a controller method the handler of `route`. The handler receives the validated input with
 * `@ContractInput()`, typed as `RouteInput<typeof route>`, and returns the success body, or
 * `reply(route, status, body)` for another declared status. With `opensUnits`, a handler of a store
 * route runs outside a unit of work and opens its own; it has no audit entry and no stored answer,
 * which commit with a unit.
 */
export function Endpoint(
  route: RouteContract,
  { opensUnits = false }: { readonly opensUnits?: boolean } = {},
): MethodDecorator {
  invariant(
    !opensUnits || (route.audit === undefined && idempotencyOf(route) === null),
    `${route.operationId} is audited or repeatable, so it runs in a unit of work`,
  );
  return applyDecorators(
    RequestMapping({ path: toRouterPath(route.path), method: NEST_METHODS[route.method] }),
    HttpCode(route.successStatus),
    SetMetadata(ROUTE_CONTRACT, route),
    SetMetadata(OPENS_UNITS, opensUnits),
  );
}

/** The contract a handler is bound to, if any. */
export function contractOf(reflector: Reflector, handler: object): RouteContract | undefined {
  // Verified boundary: only `Endpoint` sets this key, always to a RouteContract.
  return reflector.get<RouteContract | undefined>(ROUTE_CONTRACT, handler as () => unknown);
}

/** The request's input as the handler's contract parsed it. */
export const ContractInput = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<FastifyRequest>();
  invariant(inputs.has(request), '@ContractInput() is only available in an @Endpoint handler');
  return inputs.get(request);
});

/** The `StoreContext` of a request to a route under `/admin/v1/stores/{storeId}`. */
export const CurrentStore = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<FastifyRequest>();
  const store = stores.get(request);
  invariant(store !== undefined, '@CurrentStore() is only available on a route of a store');
  return store;
});

/** The `StaffContext` of a request to a route of the Platform API that names roles. */
export const CurrentStaff = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const staff = staffMembers.get(context.switchToHttp().getRequest<FastifyRequest>());
  invariant(staff !== undefined, '@CurrentStaff() is only available in the Platform API');
  return staff;
});

/** The `StorefrontCaller` of a request to a route of the Storefront API. */
export const CurrentStorefront = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const caller = callers.get(context.switchToHttp().getRequest<FastifyRequest>());
    invariant(caller !== undefined, '@CurrentStorefront() is only available in the Storefront API');
    return caller;
  },
);

const REPLY = Symbol('sb:reply');

/** A response with a status other than the route's success status. */
export interface Reply {
  readonly [REPLY]: true;
  readonly status: HttpStatus;
  readonly body: unknown;
}

/** Answers with another status the route declares, such as `503` from a readiness check. */
export function reply<R extends RouteContract, S extends keyof R['responses'] & HttpStatus>(
  _route: R,
  status: S,
  body: RouteReplyBody<R, S>,
): Reply {
  return { [REPLY]: true, status, body };
}

function isReply(value: unknown): value is Reply {
  return typeof value === 'object' && value !== null && REPLY in value;
}

const STORE_NOT_FOUND = notFoundError('Store');

/** The store a request addresses; a malformed identifier names no store, so it is `not_found`. */
function storeIdOf(request: FastifyRequest): Uuid {
  const { params } = request;
  const raw: unknown =
    typeof params === 'object' && params !== null ? Reflect.get(params, 'storeId') : undefined;
  const decoded = typeof raw === 'string' ? decodeTypeId(ID_PREFIXES.store, raw) : undefined;
  if (decoded?.ok !== true) throw new AppErrorException(STORE_NOT_FOUND);
  return decoded.value;
}

/** A route's response, serialized: what is sent, and what an idempotency key stores. */
interface Settled {
  readonly status: HttpStatus;
  /** The serialized body; `undefined` for a response without one. */
  readonly body: unknown;
  /** How the response of a `cacheable` route may be kept. */
  readonly caching?: Pick<Cacheable<unknown>, 'tags' | 'freshness'>;
}

/** The key a request claimed, and whose it is. */
interface KeyClaim {
  readonly scope: string;
  readonly key: string;
}

@Injectable()
export class EndpointInterceptor implements NestInterceptor {
  readonly #reflector: Reflector;
  readonly #access: StoreAccess | undefined;
  readonly #units: Pick<UnitOfWork, 'run'> | undefined;
  readonly #audit: Pick<StoreAuditTrail, 'record'> | undefined;
  readonly #clock: Clock | undefined;
  readonly #keys: IdempotencyStore | undefined;
  readonly #storefront: StorefrontAccess | undefined;
  readonly #staff: StaffAccess | undefined;
  readonly #platformAudit: Pick<PlatformAuditTrail, 'record'> | undefined;

  /**
   * An application without routes of a store, such as a module's test, needs no store access;
   * one without the idempotency store keeps no keys.
   */
  constructor(
    reflector: Reflector,
    @Optional() @Inject(STORE_ACCESS) access?: StoreAccess,
    @Optional() @Inject(UnitOfWork) units?: Pick<UnitOfWork, 'run'>,
    @Optional() @Inject(StoreAuditTrail) audit?: Pick<StoreAuditTrail, 'record'>,
    @Optional() @Inject(CLOCK) clock?: Clock,
    @Optional() @Inject(IDEMPOTENCY_STORE) keys?: IdempotencyStore,
    @Optional() @Inject(STOREFRONT_ACCESS) storefront?: StorefrontAccess,
    @Optional() @Inject(STAFF_ACCESS) staff?: StaffAccess,
    @Optional() @Inject(PlatformAuditTrail) platformAudit?: Pick<PlatformAuditTrail, 'record'>,
  ) {
    this.#reflector = reflector;
    this.#access = access;
    this.#units = units;
    this.#audit = audit;
    this.#clock = clock;
    this.#keys = keys;
    this.#storefront = storefront;
    this.#staff = staff;
    this.#platformAudit = platformAudit;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const route = contractOf(this.#reflector, context.getHandler());
    invariant(
      route !== undefined,
      `${context.getClass().name}.${context.getHandler().name} is not bound to a contract`,
    );
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const response = http.getResponse<FastifyReply>();
    // Verified boundary: only `Endpoint` sets this key, always to a boolean.
    const opensUnits =
      this.#reflector.get<boolean | undefined>(OPENS_UNITS, context.getHandler()) === true;
    return defer(() => this.#handle(route, request, response, next, opensUnits));
  }

  async #handle(
    route: RouteContract,
    request: FastifyRequest,
    response: FastifyReply,
    next: CallHandler,
    opensUnits: boolean,
  ): Promise<unknown> {
    const scope = storeScopeOf(route);
    const store = scope === 'store-path' ? await this.#admit(route, request) : undefined;
    if (scope === 'storefront') await this.#admitToStorefront(route, request);
    if (route.staff !== undefined) await this.#admitStaff(route, request);
    const input = parseRouteInput(route, {
      params: request.params,
      query: request.query,
      body: request.body,
      ifMatch: singleHeader(request.headers[IF_MATCH_HEADER]),
    });
    if (!input.ok) throw new AppErrorException(input.error);
    inputs.set(request, input.value);
    const claim = this.#keyOf(route, request, store);
    if (claim !== null) {
      const replay = await this.#claim(route, request, claim);
      if (replay !== null) return render(route, request, response, replay, true);
    }
    const handle = async (): Promise<Settled> => settle(route, await lastValueFrom(next.handle()));
    try {
      const settled =
        store === undefined
          ? await this.#complete(claim, await this.#recordRead(route, request, await handle()))
          : await this.#runInStore(route, request, store, handle, claim, opensUnits);
      return render(route, request, response, settled, false);
    } catch (error) {
      // The change did not happen: the key may be used again.
      if (claim !== null) await this.#keys?.release(claim.scope, claim.key);
      if (error instanceof VersionConflictException) throw versionConflictProblem(route, error);
      throw error;
    }
  }

  /**
   * The handler in a unit of work of the store, with the route's audit entry (security §12) and
   * the stored response of its idempotency key, which commit or roll back with the change.
   */
  async #runInStore(
    route: RouteContract,
    request: FastifyRequest,
    store: StoreContext,
    handle: () => Promise<Settled>,
    claim: KeyClaim | null,
    opensUnits: boolean,
  ): Promise<Settled> {
    stores.set(request, store);
    if (store.actor.kind === 'user') {
      annotateCorrelation({ actorId: encodeTypeId(ID_PREFIXES.user, store.actor.userId) });
    } else if (store.actor.kind === 'app') {
      annotateCorrelation({ actorId: encodeTypeId(ID_PREFIXES.apiToken, store.actor.tokenId) });
    }
    if (opensUnits) return handle();
    invariant(this.#units !== undefined, 'A route of a store needs the UnitOfWork');
    const { audit } = route;
    return this.#units.run(store, async () => {
      if (audit === undefined) return this.#complete(claim, await handle());
      const { result, notes } = await collectAuditNotes(handle);
      await this.#recordAudit(
        audit,
        store,
        { params: request.params, body: request.body },
        result.body,
        notes,
      );
      return this.#complete(claim, result);
    });
  }

  /** The request's idempotency key and its scope, or `null` when it keeps none. */
  #keyOf(
    route: RouteContract,
    request: FastifyRequest,
    store: StoreContext | undefined,
  ): KeyClaim | null {
    const key = orProblem(idempotencyKeyOf(route, request.headers[IDEMPOTENCY_KEY_HEADER]));
    if (key === null || this.#keys === undefined) return null;
    const scope = idempotencyScopeOf(route, {
      ...(store === undefined ? {} : { storeId: store.storeId }),
      ...(store?.actor.kind === 'user' ? { userId: store.actor.userId } : {}),
      ...(store?.actor.kind === 'app' ? { apiTokenId: store.actor.tokenId } : {}),
      ...this.#shopperCaller(route, request),
      ...withSession(sessionTokenOf(request.headers.cookie, route.surface)),
    });
    return scope === null ? null : { scope, key };
  }

  /**
   * Whose cart or account a route acts on: the store it was admitted to, and the cart's or the
   * session's token.
   */
  #shopperCaller(
    route: RouteContract,
    request: FastifyRequest,
  ): { storeId?: string; shopperToken?: string } {
    const caller = callers.get(request);
    const header =
      route.cartToken === true
        ? CART_TOKEN_HEADER
        : route.customerToken === true
          ? CUSTOMER_TOKEN_HEADER
          : null;
    const shopperToken = header === null ? undefined : singleHeader(request.headers[header]);
    if (caller === undefined || shopperToken === undefined) return {};
    return { storeId: caller.context.storeId, shopperToken };
  }

  /** Claims the key; the stored response to replay, if the same request already succeeded. */
  async #claim(
    route: RouteContract,
    request: FastifyRequest,
    claim: KeyClaim,
  ): Promise<Settled | null> {
    invariant(this.#keys !== undefined && this.#clock !== undefined, 'Keys need their store');
    // The request as sent, not as parsed: the same key with any other payload is a conflict.
    const requestHash = requestHashOf(route, {
      params: request.params,
      query: request.query,
      body: request.body,
    });
    const { record } = await this.#keys.claim({ ...claim, requestHash, now: this.#clock.now() });
    if (record === null) return null;
    const decision = decideOnRecord(record, requestHash);
    if (decision.kind === 'refuse') throw new AppErrorException(decision.error);
    return {
      status: decision.response.status as HttpStatus,
      body: decision.response.body ?? undefined,
    };
  }

  /** Stores a successful response under the request's key, in the current unit if any. */
  async #complete(claim: KeyClaim | null, settled: Settled): Promise<Settled> {
    if (claim === null || settled.status >= 300) return settled;
    invariant(this.#keys !== undefined && this.#clock !== undefined, 'Keys need their store');
    await this.#keys.complete(
      claim.scope,
      claim.key,
      { status: settled.status, body: settled.body ?? null },
      this.#clock.now(),
    );
    return settled;
  }

  /**
   * The route's audit entry (security §12), in the unit of work of the change: it commits with it
   * and rolls back with it. The resource is the one the response names, else the last one of the
   * path; the summary names the fields the body set, and what the handler noted.
   */
  async #recordAudit(
    action: string,
    store: StoreContext,
    input: { readonly params: unknown; readonly body: unknown },
    result: unknown,
    notes: AuditSummary,
  ): Promise<void> {
    invariant(
      this.#audit !== undefined && this.#clock !== undefined,
      'An audited route of a store needs the StoreAuditTrail and the clock',
    );
    const resourceId = identifierIn(result) ?? lastIdentifierIn(input.params) ?? null;
    const fields = isRecord(input.body) ? Object.keys(input.body) : [];
    await this.#audit.record({
      action,
      actor: auditActorOf(store),
      resourceType: action.slice(0, action.indexOf('.')),
      resourceId,
      summary: { ...(fields.length === 0 ? {} : { fields }), ...notes },
      occurredAt: this.#clock.now(),
    });
  }

  /** The context of a request to a route of a store, or the problem that refuses it. */
  async #admit(route: RouteContract, request: FastifyRequest): Promise<StoreContext> {
    invariant(this.#access !== undefined, 'A route of a store needs STORE_ACCESS');
    const context = orProblem(await this.#access.resolve(request, storeIdOf(request), route));
    const { permission } = route;
    // defineRoute guarantees a permission of the catalog; anything else is refused all the same.
    invariant(
      permission !== undefined && isPermission(permission),
      `Route ${route.operationId} of a store declares no permission of the catalog`,
    );
    if (!permits(context, permission)) {
      throw new AppErrorException(permissionDenied(permission, context.actor.kind));
    }
    return context;
  }

  /** Admits a request to the Platform API: a staff member whose role the route names. */
  async #admitStaff(route: RouteContract, request: FastifyRequest): Promise<void> {
    invariant(this.#staff !== undefined, 'The Platform API needs STAFF_ACCESS');
    const staff = orProblem(await this.#staff.resolve(request));
    annotateCorrelation({ actorId: encodeTypeId(ID_PREFIXES.user, staff.userId) });
    if (!mayCall(staff, route)) throw new AppErrorException(roleDenied(staff.role));
    staffMembers.set(request, staff);
  }

  /**
   * The audit entry of what a staff member read, with what they looked for (security §13); written
   * before the answer leaves, which fails without it.
   */
  async #recordRead(
    route: RouteContract,
    request: FastifyRequest,
    settled: Settled,
  ): Promise<Settled> {
    const staff = staffMembers.get(request);
    if (staff === undefined || route.method !== 'GET') return settled;
    invariant(
      this.#platformAudit !== undefined && this.#clock !== undefined && route.audit !== undefined,
      'A route of the Platform API needs the PlatformAuditTrail, the clock and its audit action',
    );
    const query = isRecord(request.query) ? request.query : {};
    await this.#platformAudit.record({
      action: route.audit,
      actor: staffActor(staff),
      resourceType: route.audit.slice(0, route.audit.indexOf('.')),
      resourceId: lastIdentifierIn(request.params) ?? null,
      summary: Object.fromEntries(
        Object.entries(query).flatMap(([key, value]) =>
          typeof value === 'string' && value !== '' && key !== 'cursor' ? [[key, value]] : [],
        ),
      ),
      occurredAt: this.#clock.now(),
      // The merchant reads of visits and of changes, not of every look at their account.
      organizationId: null,
      storeId: identifierOf(request.params, 'storeId') ?? identifierOf(query, 'storeId'),
    });
    return settled;
  }

  /** Admits a request to the Storefront API by its credential, or throws its problem. */
  async #admitToStorefront(route: RouteContract, request: FastifyRequest): Promise<void> {
    invariant(this.#storefront !== undefined, 'The Storefront API needs STOREFRONT_ACCESS');
    const caller = orProblem(await this.#storefront.resolve(request, route));
    annotateCorrelation({ storeId: caller.context.storeId });
    callers.set(request, caller);
  }
}

function singleHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(', ') : value;
}

function withSession(token: string | undefined): { sessionToken?: string } {
  return token === undefined ? {} : { sessionToken: token };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const PREFIXES: ReadonlySet<string> = new Set(Object.values(ID_PREFIXES));

/** The UUID of a TypeID of any entity, such as `inv_01h…`; undefined for anything else. */
function uuidOfTypeId(value: unknown): Uuid | undefined {
  if (typeof value !== 'string') return undefined;
  const prefix = value.slice(0, value.lastIndexOf('_'));
  if (!PREFIXES.has(prefix)) return undefined;
  const decoded = decodeTypeId(prefix as (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES], value);
  return decoded.ok ? decoded.value : undefined;
}

/** The identifier a response body names as its `id`. */
function identifierIn(result: unknown): Uuid | undefined {
  return isRecord(result) ? uuidOfTypeId(result.id) : undefined;
}

/** The last identifier among the path's parameters: the resource the route acts on. */
function lastIdentifierIn(params: unknown): Uuid | undefined {
  if (!isRecord(params)) return undefined;
  return Object.values(params)
    .map(uuidOfTypeId)
    .findLast((id) => id !== undefined);
}

function identifierOf(values: unknown, name: string): Uuid | null {
  return isRecord(values) ? (uuidOfTypeId(values[name]) ?? null) : null;
}

function auditActorOf({ actor }: StoreContext): AuditActor {
  if (actor.kind !== 'user') return recordedActor(actor);
  return { type: actor.isSupport === true ? 'staff' : 'user', id: actor.userId };
}

/** The handler's result, serialized through the contract's schema of its status. */
function settle(route: RouteContract, result: unknown): Settled {
  invariant(
    (route.cacheable === true) === isCacheable(result),
    `${route.operationId}: a cacheable route, and no other, returns cacheable(…)`,
  );
  if (isCacheable(result)) {
    return {
      status: route.successStatus,
      body: serializeResponse(route, route.successStatus, result.body),
      caching: result,
    };
  }
  return isReply(result)
    ? { status: result.status, body: serializeResponse(route, result.status, result.body) }
    : { status: route.successStatus, body: serializeResponse(route, route.successStatus, result) };
}

/**
 * Sends a settled response: the resource's `ETag` when it is versioned, and `Idempotent-Replayed`
 * when it is a stored one. A `cacheable` response gets the `ETag` of its content and its caching
 * headers, and is not sent again to a client that has it.
 */
function render(
  route: RouteContract,
  request: FastifyRequest,
  reply: FastifyReply,
  { status, body, caching }: Settled,
  replayed: boolean,
): unknown {
  const version = route.versioned === true ? versionOf(body) : undefined;
  if (version !== undefined) void reply.header(ETAG_HEADER, etagOf(version));
  if (replayed) void reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
  if (caching !== undefined) {
    const etag = contentEtag(body);
    void reply.headers({ ...cachingHeaders(caching), [ETAG_HEADER]: etag });
    if (matchesEtag(singleHeader(request.headers[IF_NONE_MATCH_HEADER]), etag)) {
      return new Response(null, { status: 304 });
    }
  }
  if (status === route.successStatus) return body;
  // NestJS sends a returned Web Response with its own status, overriding the route's default.
  return body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
}
