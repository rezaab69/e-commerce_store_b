// Binds controller methods to route contracts (API design §3; tech stack §3.2). One decorator sets
// the route and its success status; a global interceptor validates the request against the
// contract before the handler runs and serializes the handler's result through the contract's
// response schema, so undeclared fields never leave the API.
import {
  applyDecorators,
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  HttpCode,
  Injectable,
  type NestInterceptor,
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
} from '@sb/contracts';
import { invariant } from '@sb/core';
import type { FastifyRequest } from 'fastify';
import { map, type Observable, throwError } from 'rxjs';

import { AppErrorException } from './problem-filter.ts';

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

@Injectable()
export class EndpointInterceptor implements NestInterceptor {
  readonly #reflector: Reflector;

  constructor(reflector: Reflector) {
    this.#reflector = reflector;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const route = contractOf(this.#reflector, context.getHandler());
    invariant(
      route !== undefined,
      `${context.getClass().name}.${context.getHandler().name} is not bound to a contract`,
    );
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const input = parseRouteInput(route, {
      params: request.params,
      query: request.query,
      body: request.body,
    });
    if (!input.ok) return throwError(() => new AppErrorException(input.error));
    inputs.set(request, input.value);
    return next.handle().pipe(map((result: unknown) => toResponse(route, result)));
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
