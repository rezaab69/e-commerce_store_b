// The HTTP application: NestJS on Fastify, the request pipeline (request identifier, W3C trace
// context, correlation for logs, one log line per request), the reference UI outside production,
// and the start-up check that routes and contracts match one to one.
import { AsyncResource } from 'node:async_hooks';

import type { DynamicModule } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, NestFactory, Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { ROUTE_CONTRACTS, type RouteContract } from '@sb/contracts';
import {
  encodeTypeId,
  ID_PREFIXES,
  type IdGenerator,
  InvariantError,
  type RandomSource,
  webCryptoRandom,
} from '@sb/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { type Correlation, runWithCorrelation } from '../correlation.ts';
import { NestPinoLogger } from '../logging/nest-logger.ts';
import { readPackageVersion } from '../version.ts';
import { REFERENCE_PREFIX, registerReferenceUi } from './reference-ui.ts';
import {
  collectBoundHandlers,
  findRouteBindingProblems,
  type RegisteredRoute,
} from './route-check.ts';
import { startServerSpan } from './trace-context.ts';

export interface HttpAppOptions {
  readonly env: ApiEnv;
  readonly logger: Logger;
  /** Creates request identifiers. */
  readonly ids: IdGenerator;
  /** Creates trace and span identifiers; defaults to the Web Crypto API. */
  readonly random?: RandomSource;
  /** The contracts the application must implement; defaults to every route contract. */
  readonly contracts?: readonly RouteContract[];
}

/** Larger bodies are refused with 413; uploads go straight to object storage (API design §6.2). */
export const BODY_LIMIT_BYTES = 1_048_576;

const REQUEST_ID_HEADER = 'x-request-id';

/** Fastify configured for the API. Its own logger is off: the request hooks log instead. */
export function createFastifyAdapter(ids: IdGenerator): FastifyAdapter {
  return new FastifyAdapter({
    logger: false,
    // The identifier is always the API's own; a client cannot choose what appears in the logs.
    requestIdHeader: false,
    genReqId: () => encodeTypeId(ID_PREFIXES.request, ids.next()),
    bodyLimit: BODY_LIMIT_BYTES,
  });
}

/**
 * Options for creating the NestJS application. The API accepts JSON bodies only, so NestJS adds no
 * body parsers of its own (it would add form bodies, which browsers can send across sites);
 * Fastify's JSON parser stays.
 */
export const NEST_HTTP_OPTIONS = Object.freeze({ bodyParser: false });

/** Creates, configures and initializes the HTTP application, ready to listen. */
export async function createHttpApp(
  module: DynamicModule,
  options: HttpAppOptions,
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    module,
    createFastifyAdapter(options.ids),
    { ...NEST_HTTP_OPTIONS, logger: new NestPinoLogger(options.logger), abortOnError: false },
  );
  await initHttpApp(app, options);
  return app;
}

/**
 * Installs the request pipeline and the reference UI, initializes the application, and checks
 * that every contract has exactly one handler and every route a contract.
 *
 * @throws {InvariantError} listing every mismatch; the application is closed first.
 */
export async function initHttpApp(
  app: NestFastifyApplication,
  options: HttpAppOptions,
): Promise<void> {
  const contracts = options.contracts ?? ROUTE_CONTRACTS;
  const fastify = app.getHttpAdapter().getInstance();
  const registered: RegisteredRoute[] = [];
  fastify.addHook('onRoute', (route) => {
    for (const method of [route.method].flat()) registered.push({ method, url: route.url });
  });
  installRequestPipeline(fastify, options.logger, options.random ?? webCryptoRandom);
  if (options.env.APP_ENV !== 'production') {
    await registerReferenceUi(app, contracts, readPackageVersion());
  }
  await app.init();
  await fastify.ready();

  const problems = findRouteBindingProblems(
    contracts,
    collectBoundHandlers(app.get(DiscoveryService), app.get(MetadataScanner), app.get(Reflector)),
    registered.filter(({ url }) => !url.startsWith(REFERENCE_PREFIX)),
  );
  if (problems.length > 0) {
    await app.close();
    throw new InvariantError(`Routes and contracts do not match:\n  ${problems.join('\n  ')}`);
  }
}

function installRequestPipeline(
  fastify: FastifyInstance,
  logger: Logger,
  random: RandomSource,
): void {
  const contexts = new WeakMap<
    FastifyRequest,
    { correlation: Correlation; resource: AsyncResource }
  >();
  let closing = false;

  // JSON only: any other body is refused with 415 before a handler runs.
  fastify.removeContentTypeParser('text/plain');

  // While closing, responses ask clients to close their connections; otherwise a keep-alive
  // connection would hold the server open until its idle timeout.
  fastify.addHook('preClose', (done) => {
    closing = true;
    done();
  });

  fastify.addHook('onRequest', (request, reply, done) => {
    const span = startServerSpan(request.headers.traceparent, random);
    const correlation: Correlation = {
      requestId: request.id,
      traceId: span.traceId,
      spanId: span.spanId,
    };
    void reply.header(REQUEST_ID_HEADER, request.id);
    runWithCorrelation(correlation, () => {
      const resource = new AsyncResource('sb.request');
      contexts.set(request, { correlation, resource });
      resource.runInAsyncScope(done, request.raw);
    });
  });

  // Reading the body leaves the async context of the request; enter it again for the handler.
  fastify.addHook('preValidation', (request, _reply, done) => {
    const context = contexts.get(request);
    if (context === undefined) done();
    else context.resource.runInAsyncScope(done, request.raw);
  });

  // API responses are private unless a route says otherwise (storefront caching comes in P3).
  fastify.addHook('onSend', (_request, reply, payload, done) => {
    if (!reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
    if (closing) void reply.header('connection', 'close');
    done(null, payload);
  });

  fastify.addHook('onResponse', (request, reply, done) => {
    const route = request.routeOptions.url;
    logger.info(
      {
        event: 'http.request',
        ...contexts.get(request)?.correlation,
        method: request.method,
        // The route template, not the address: it carries no identifiers or query values.
        route: route ?? null,
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      'request completed',
    );
    done();
  });
}
