// Binds controller methods to route contracts (API design §3; tech stack §3.2). One decorator sets
// the route and its success status; a global interceptor validates the request against the
// contract before the handler runs and serializes the handler's result through the contract's
// response schema, so undeclared fields never leave the API.
//
// The same interceptor is the tenant interceptor (system architecture §7.3; P1.3.1). For a route
// under `/admin/v1/stores/{storeId}` it first decides whether the caller may act on the store:
// no session answers 401, and a store that does not exist or that the caller is not a member of
// answers 404, before the input is even validated, so a stranger learns nothing about the store
// (P1.3.6). The handler then runs in a unit of work of the store (`withStore`), with the store
// context available through `@CurrentStore()`; the unit commits after the response is built.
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
  type HttpMethod,
  type HttpStatus,
  parseRouteInput,
  type RouteContract,
  type RouteReplyBody,
  serializeResponse,
  storeScopeOf,
} from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  notFoundError,
  type Uuid,
} from '@sb/core';
import type { FastifyRequest } from 'fastify';
import { defer, lastValueFrom, type Observable } from 'rxjs';

import { annotateCorrelation } from '../correlation.ts';
import { UnitOfWork } from '../database/unit-of-work.ts';
import type { StoreAccess, StoreContext } from '../tenant/store-context.ts';
import { STORE_ACCESS } from '../tokens.ts';
import { AppErrorException, orProblem } from './problem-filter.ts';

const ROUTE_CONTRACT = Symbol('sb:route-contract');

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

/** `/stores/{storeId}` → `/stores/:storeId`, the path syntax of the router. */
export function toRouterPath(path: string): string {
  return path.replaceAll(/\{([^}]+)\}/g, ':$1');
}

/**
 * Makes a controller method the handler of `route`. The handler receives the validated input with
 * `@ContractInput()`, typed as `RouteInput<typeof route>`, and returns the success body, or
 * `reply(route, status, body)` for another declared status.
 */
export function Endpoint(route: RouteContract): MethodDecorator {
  return applyDecorators(
    RequestMapping({ path: toRouterPath(route.path), method: NEST_METHODS[route.method] }),
    HttpCode(route.successStatus),
    SetMetadata(ROUTE_CONTRACT, route),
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

@Injectable()
export class EndpointInterceptor implements NestInterceptor {
  readonly #reflector: Reflector;
  readonly #access: StoreAccess | undefined;
  readonly #units: Pick<UnitOfWork, 'run'> | undefined;

  /** An application without routes of a store, such as a module's test, needs no store access. */
  constructor(
    reflector: Reflector,
    @Optional() @Inject(STORE_ACCESS) access?: StoreAccess,
    @Optional() @Inject(UnitOfWork) units?: Pick<UnitOfWork, 'run'>,
  ) {
    this.#reflector = reflector;
    this.#access = access;
    this.#units = units;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const route = contractOf(this.#reflector, context.getHandler());
    invariant(
      route !== undefined,
      `${context.getClass().name}.${context.getHandler().name} is not bound to a contract`,
    );
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    return defer(() => this.#handle(route, request, next));
  }

  async #handle(
    route: RouteContract,
    request: FastifyRequest,
    next: CallHandler,
  ): Promise<unknown> {
    const store = storeScopeOf(route) === 'store-path' ? await this.#admit(request) : undefined;
    const input = parseRouteInput(route, {
      params: request.params,
      query: request.query,
      body: request.body,
    });
    if (!input.ok) throw new AppErrorException(input.error);
    inputs.set(request, input.value);
    const handle = async (): Promise<unknown> =>
      toResponse(route, await lastValueFrom(next.handle()));
    if (store === undefined) return handle();
    stores.set(request, store);
    if (store.actor.kind === 'user') {
      annotateCorrelation({ actorId: encodeTypeId(ID_PREFIXES.user, store.actor.userId) });
    }
    invariant(this.#units !== undefined, 'A route of a store needs the UnitOfWork');
    return this.#units.run(store, handle);
  }

  /** The context of a request to a route of a store, or the problem that refuses it. */
  async #admit(request: FastifyRequest): Promise<StoreContext> {
    invariant(this.#access !== undefined, 'A route of a store needs STORE_ACCESS');
    return orProblem(await this.#access.resolve(request, storeIdOf(request)));
  }
}

function toResponse(route: RouteContract, result: unknown): unknown {
  if (!isReply(result)) return serializeResponse(route, route.successStatus, result);
  // NestJS sends a returned Web Response with its own status, overriding the route's default.
  const body = serializeResponse(route, result.status, result.body);
  return body === undefined
    ? new Response(null, { status: result.status })
    : new Response(JSON.stringify(body), {
        status: result.status,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
}
