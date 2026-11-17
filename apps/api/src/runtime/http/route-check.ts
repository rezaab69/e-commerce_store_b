// The build check of API design §3: every contract has exactly one handler, and every route the
// server registered belongs to a contract. The API runs it at start-up, so a mismatch fails every
// test that starts the app, and a deployment, before any request is served.
import type { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { RouteContract } from '@sb/contracts';

import { contractOf, toRouterPath } from './endpoint.ts';

/** A controller method bound to a contract with `@Endpoint`. */
export interface BoundHandler {
  readonly contract: RouteContract;
  /** `Controller.method`, for messages. */
  readonly handler: string;
}

/** A route the HTTP server registered. */
export interface RegisteredRoute {
  readonly method: string;
  readonly url: string;
}

/** Every mismatch between contracts, handlers and registered routes, as messages. */
export function findRouteBindingProblems(
  contracts: readonly RouteContract[],
  bound: readonly BoundHandler[],
  registered: readonly RegisteredRoute[],
): string[] {
  const problems: string[] = [];
  const known = new Set(contracts);
  const handlers = new Map<RouteContract, string[]>();
  for (const { contract, handler } of bound) {
    if (!known.has(contract)) {
      problems.push(
        `${handler} is bound to ${contract.operationId}, which is not in ROUTE_CONTRACTS`,
      );
    }
    handlers.set(contract, [...(handlers.get(contract) ?? []), handler]);
  }
  for (const contract of contracts) {
    const names = handlers.get(contract) ?? [];
    if (names.length === 0) {
      problems.push(`${contract.operationId} (${contract.method} ${contract.path}) has no handler`);
    } else if (names.length > 1) {
      problems.push(
        `${contract.operationId} has ${String(names.length)} handlers: ${names.join(', ')}`,
      );
    }
  }
  const expected = new Set(
    bound.map(({ contract }) => `${contract.method} ${toRouterPath(contract.path)}`),
  );
  for (const { method, url } of registered) {
    // The router answers HEAD for every GET route by itself.
    if (method !== 'HEAD' && !expected.has(`${method} ${url}`)) {
      problems.push(`${method} ${url} is not bound to a contract`);
    }
  }
  return problems;
}

/** The controller methods of the application that `@Endpoint` bound to a contract. */
export function collectBoundHandlers(
  discovery: DiscoveryService,
  scanner: MetadataScanner,
  reflector: Reflector,
): BoundHandler[] {
  const bound: BoundHandler[] = [];
  for (const { metatype } of discovery.getControllers()) {
    if (typeof metatype !== 'function') continue;
    const prototype: unknown = metatype.prototype;
    if (typeof prototype !== 'object' || prototype === null) continue;
    for (const method of scanner.getAllMethodNames(prototype)) {
      const handler: unknown = Reflect.get(prototype, method);
      if (typeof handler !== 'function') continue;
      const contract = contractOf(reflector, handler);
      if (contract !== undefined) bound.push({ contract, handler: `${metatype.name}.${method}` });
    }
  }
  return bound;
}
