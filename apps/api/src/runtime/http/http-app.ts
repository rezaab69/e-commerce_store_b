// The HTTP application: NestJS on Fastify, the request pipeline (request identifier, the request's
// server span in W3C trace context, correlation for logs, one log line per request), the browser
// rules and rate limits applied before a body is read, the reference UI outside production, and
// the start-up check that routes and contracts match one to one.
import { AsyncResource } from 'node:async_hooks';

import type { DynamicModule } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, NestFactory, Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  context,
  isSpanContextValid,
  propagation,
  ROOT_CONTEXT,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';
import {
  deprecationHeadersOf,
  RATE_LIMIT_HEADERS,
  ROUTE_CONTRACTS,
  type RouteContract,
} from '@sb/contracts';
import { appError, encodeTypeId, ID_PREFIXES, type IdGenerator, InvariantError } from '@sb/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { runWithOrigin } from '../audit/request-origin.ts';
import { type Correlation, currentCorrelation, runWithCorrelation } from '../correlation.ts';
import { NestPinoLogger } from '../logging/nest-logger.ts';
import type { ApiClients } from '../tenant/api-clients.ts';
import type { StorefrontAccess } from '../tenant/storefront-context.ts';
import { API_CLIENTS, RATE_LIMITER, STOREFRONT_ACCESS } from '../tokens.ts';
import { readPackageVersion } from '../version.ts';
import {
  checkRequestForgery,
  corsHeaders,
  type CrossOriginPolicy,
  crossOriginPolicy,
  PAGE_SECURITY_HEADERS,
  preflightHeaders,
  SECURITY_HEADERS,
} from './browser-policy.ts';
import { toRouterPath } from './endpoint.ts';
import { AppErrorException } from './problem-filter.ts';
import { bucketOf, cartBucketOf, checkoutBucketOf, type RateLimiter } from './rate-limit.ts';
import { installFormParser, installJsonParser } from './raw-body.ts';
import { REFERENCE_PREFIX, registerReferenceUi } from './reference-ui.ts';
import {
  collectBoundHandlers,
  findRouteBindingProblems,
  type RegisteredRoute,
} from './route-check.ts';

export interface HttpAppOptions {
  readonly env: ApiEnv;
  readonly logger: Logger;
  /** Creates request identifiers. */
  readonly ids: IdGenerator;
  /** The contracts the application must implement; defaults to every route contract. */
  readonly contracts?: readonly RouteContract[];
}

/** Larger bodies are refused with 413; uploads go straight to object storage (API design §6.2). */
export const BODY_LIMIT_BYTES = 1_048_576;

const REQUEST_ID_HEADER = 'x-request-id';

/** The tracer of the request pipeline's server spans. */
const tracer = trace.getTracer('@sb/api');

/**
 * Fastify configured for the API. Its own logger is off: the request hooks log instead. With
 * `trustProxyHops` above 0, `request.ip` is the client's address from `X-Forwarded-For`, as the
 * per-IP rate limits need behind a load balancer; nobody else can set it.
 */
export function createFastifyAdapter(ids: IdGenerator, trustProxyHops = 0): FastifyAdapter {
  return new FastifyAdapter({
    logger: false,
    // The identifier is always the API's own; a client cannot choose what appears in the logs.
    requestIdHeader: false,
    genReqId: () => encodeTypeId(ID_PREFIXES.request, ids.next()),
    bodyLimit: BODY_LIMIT_BYTES,
    // The nearest `trustProxyHops` proxies are trusted; addresses they forward from are not.
    trustProxy: (_address: string, hop: number) => hop < trustProxyHops,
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
    createFastifyAdapter(options.ids, options.env.TRUST_PROXY_HOPS),
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest declares its options as a class; an object literal is its documented form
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
  installRequestPipeline(fastify, options.logger);
  installRequestPolicies(fastify, {
    contracts,
    policy: crossOriginPolicy(options.env.ADMIN_URL, options.env.CONSOLE_URL),
    // Verified boundary: what the application registers for each token.
    limiter: optional(app, RATE_LIMITER) as RateLimiter | undefined,
    storefront: optional(app, STOREFRONT_ACCESS) as StorefrontAccess | undefined,
    apiClients: optional(app, API_CLIENTS) as ApiClients | undefined,
  });
  if (options.env.APP_ENV !== 'production') {
    await registerReferenceUi(app, contracts, readPackageVersion());
  }
  await app.init();
  await fastify.ready();

  const problems = findRouteBindingProblems(
    contracts,
    collectBoundHandlers(app.get(DiscoveryService), app.get(MetadataScanner), app.get(Reflector)),
    // Preflights have one route for every path, outside the contracts.
    registered.filter(
      ({ url, method }) => !url.startsWith(REFERENCE_PREFIX) && method !== 'OPTIONS',
    ),
  );
  if (problems.length > 0) {
    await app.close();
    throw new InvariantError(`Routes and contracts do not match:\n  ${problems.join('\n  ')}`);
  }
}

/** A provider the application may lack, such as the rate limiter in a module's own tests. */
function optional(app: NestFastifyApplication, token: symbol): unknown {
  try {
    return app.get<unknown>(token, { strict: false });
  } catch {
    return undefined;
  }
}

interface RequestPolicies {
  readonly contracts: readonly RouteContract[];
  readonly policy: CrossOriginPolicy;
  /** Without one, nothing is rate-limited. */
  readonly limiter: RateLimiter | undefined;
  /** Tells the clients of the Storefront API apart. */
  readonly storefront: StorefrontAccess | undefined;
  /** Tells the programs with an API token apart, and counts what they call. */
  readonly apiClients: ApiClients | undefined;
}

function setRateLimitHeaders(
  reply: FastifyReply,
  verdict: { limit: number; remaining: number; resetSeconds: number },
): void {
  void reply.headers({
    [RATE_LIMIT_HEADERS.limit]: String(verdict.limit),
    [RATE_LIMIT_HEADERS.remaining]: String(verdict.remaining),
    [RATE_LIMIT_HEADERS.reset]: String(verdict.resetSeconds),
  });
}

/**
 * What runs before a request's body is read (API design §8; security §6.2–6.3): the CORS headers
 * of the caller's origin, on every response so that the admin can read problems too; the rate
 * limit of the route's bucket; the request-forgery check. Then, on every response, the security
 * headers. Preflights are answered by one `OPTIONS` route for every path.
 */
function installRequestPolicies(
  fastify: FastifyInstance,
  { contracts, policy, limiter, storefront, apiClients }: RequestPolicies,
): void {
  const routes = new Map(
    contracts.map((contract) => [`${contract.method} ${toRouterPath(contract.path)}`, contract]),
  );
  const routeOf = (request: FastifyRequest): RouteContract | undefined => {
    const url = request.routeOptions.url;
    return url === undefined ? undefined : routes.get(`${request.method} ${url}`);
  };

  fastify.options('/*', (request, reply) => {
    void reply
      .headers(preflightHeaders(policy, request.headers.origin, request.url))
      .code(204)
      .send();
  });

  fastify.addHook('onRequest', async (request, reply) => {
    const route = routeOf(request);
    void reply.headers(corsHeaders(policy, request.headers.origin, route));
    if (route === undefined) return;
    void reply.headers(deprecationHeadersOf(route));
    const client = storefront?.identify(request) ?? null;
    const buckets =
      limiter === undefined
        ? []
        : [
            bucketOf(route, request, client, apiClients?.identify(request) ?? null),
            cartBucketOf(route, request),
            checkoutBucketOf(route, request, client),
          ];
    for (const bucket of buckets) {
      if (limiter === undefined || bucket === null) continue;
      const verdict = await limiter.take(bucket.key, bucket.rule);
      setRateLimitHeaders(reply, verdict);
      if (!verdict.allowed) {
        throw new AppErrorException(
          appError('rate_limited', 'Too many requests. Wait before trying again.', {
            meta: { retryAfterSeconds: verdict.retryAfterSeconds },
          }),
        );
      }
    }
    checkRequestForgery(policy, route, request.headers);
  });

  // Asked again once it is answered: the first request with a token is known only now.
  fastify.addHook('onResponse', (request, reply, done) => {
    const route = routeOf(request);
    const client = route === undefined ? null : (apiClients?.identify(request) ?? null);
    if (route !== undefined && client !== null) {
      apiClients?.record(client, route, reply.statusCode);
    }
    done();
  });

  fastify.addHook('onSend', (request, reply, payload, done) => {
    void reply.headers(
      request.url.startsWith(REFERENCE_PREFIX) ? PAGE_SECURITY_HEADERS : SECURITY_HEADERS,
    );
    done(null, payload);
  });
}

interface RequestContext {
  /** The correlation record the request's code runs with, store and actor included. */
  readonly correlation: Correlation;
  /** Re-enters the request's async context, which reading the body leaves. */
  readonly resource: AsyncResource;
  readonly span: Span;
}

/**
 * The request's server span (API design §2): it continues the caller's W3C trace, or starts one.
 * It is named by the route template and records neither the path nor the query string, which can
 * carry identifiers and tokens.
 */
function startRequestSpan(request: FastifyRequest): Span {
  const route = request.routeOptions.url;
  return tracer.startSpan(
    route === undefined ? request.method : `${request.method} ${route}`,
    {
      kind: SpanKind.SERVER,
      attributes: {
        'http.request.method': request.method,
        'url.scheme': request.protocol,
        'network.protocol.version': request.raw.httpVersion,
        'sb.request.id': request.id,
        ...(route === undefined ? {} : { 'http.route': route }),
      },
    },
    propagation.extract(ROOT_CONTEXT, request.headers),
  );
}

/** Ends the request's span with the response status, or as aborted without one. */
function endRequestSpan(span: Span, status: number | undefined): void {
  if (status === undefined) {
    // The client went away before the response was sent.
    span.setAttribute('error.type', 'aborted');
  } else {
    span.setAttribute('http.response.status_code', status);
    // Client errors are the client's; only server errors mark the span as failed.
    if (status >= 500) {
      span.setAttribute('error.type', String(status));
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
  }
  span.end();
}

function installRequestPipeline(fastify: FastifyInstance, logger: Logger): void {
  const contexts = new WeakMap<FastifyRequest, RequestContext>();
  // A request that was aborted can still reach onResponse: its span ends once.
  const ended = new WeakSet<Span>();
  const finish = (
    request: FastifyRequest,
    status: number | undefined,
  ): RequestContext | undefined => {
    const requestContext = contexts.get(request);
    if (requestContext !== undefined && !ended.has(requestContext.span)) {
      ended.add(requestContext.span);
      endRequestSpan(requestContext.span, status);
    }
    return requestContext;
  };
  let closing = false;

  // JSON only, and forms at the token endpoint: any other body is refused with 415 before a handler
  // runs.
  fastify.removeContentTypeParser('text/plain');
  installJsonParser(fastify);
  installFormParser(fastify);

  // While closing, responses ask clients to close their connections; otherwise a keep-alive
  // connection would hold the server open until its idle timeout.
  fastify.addHook('preClose', (done) => {
    closing = true;
    done();
  });

  fastify.addHook('onRequest', (request, reply, done) => {
    const span = startRequestSpan(request);
    const spanContext = span.spanContext();
    const traceIds = isSpanContextValid(spanContext)
      ? { traceId: spanContext.traceId, spanId: spanContext.spanId }
      : {};
    void reply.header(REQUEST_ID_HEADER, request.id);
    const userAgent = request.headers['user-agent'];
    context.with(trace.setSpan(context.active(), span), () => {
      // The client's address and user agent, for the audit log only: they stay out of the logs.
      runWithOrigin({ ip: request.ip, userAgent }, () => {
        runWithCorrelation({ requestId: request.id, ...traceIds }, () => {
          const resource = new AsyncResource('sb.request');
          contexts.set(request, { correlation: currentCorrelation(), resource, span });
          resource.runInAsyncScope(done, request.raw);
        });
      });
    });
  });

  // Reading the body leaves the async context of the request; enter it again for the handler.
  fastify.addHook('preValidation', (request, _reply, done) => {
    const requestContext = contexts.get(request);
    if (requestContext === undefined) done();
    else requestContext.resource.runInAsyncScope(done, request.raw);
  });

  // API responses are private unless a route says otherwise (`cacheable`).
  fastify.addHook('onSend', (_request, reply, payload, done) => {
    if (!reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store');
    if (closing) void reply.header('connection', 'close');
    done(null, payload);
  });

  fastify.addHook('onRequestAbort', (request, done) => {
    finish(request, undefined);
    done();
  });

  fastify.addHook('onResponse', (request, reply, done) => {
    const requestContext = finish(request, reply.statusCode);
    const route = request.routeOptions.url;
    logger.info(
      {
        event: 'http.request',
        ...requestContext?.correlation,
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
