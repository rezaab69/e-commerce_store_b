// The one place where failures become problem details (API design §7; engineering standards
// §4.2): expected failures keep their code and message; anything else is a defect, logged with
// its stack, recorded on the request's span, reported to error tracking (infrastructure §8), and
// answered as a bare `internal_error` that reveals nothing.
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Inject,
} from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import { PROBLEM_CONTENT_TYPE, toProblem } from '@sb/contracts';
import { type AppError, appError, type ErrorCode, type Result } from '@sb/core';
import { type ErrorReporter, toSafeError } from '@sb/telemetry';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { currentCorrelation } from '../correlation.ts';
import { API_ENV, ERROR_REPORTER, LOGGER } from '../tokens.ts';

/** What a problem carries besides its details, such as the current state of a version conflict. */
export interface ProblemExtras {
  /** Fields added to the problem details, already serialized by the route's contract. */
  readonly body?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
}

/** An expected failure that ends the request; the filter answers it with its problem details. */
export class AppErrorException extends Error {
  override name = 'AppErrorException';
  readonly error: AppError;
  readonly extras: ProblemExtras;

  constructor(error: AppError, extras: ProblemExtras = {}) {
    super(error.message);
    this.error = error;
    this.extras = extras;
  }
}

/** The value of a successful `Result`; the error of a failed one ends the request as a problem. */
export function orProblem<T>(result: Result<T, AppError>): T {
  if (result.ok) return result.value;
  throw new AppErrorException(result.error);
}

/** Headers a problem carries besides its body: `Retry-After` on `rate_limited`. */
export function problemHeaders(error: AppError): Readonly<Record<string, string>> {
  const retryAfter = error.meta.retryAfterSeconds;
  return error.code === 'rate_limited' && typeof retryAfter === 'number'
    ? { 'retry-after': String(retryAfter) }
    : {};
}

interface FrameworkError {
  readonly code: ErrorCode;
  readonly message: string;
}

/** Client errors the HTTP layer reports before a handler runs, by status; others are 400. */
const FRAMEWORK_ERRORS: Readonly<Partial<Record<number, FrameworkError>>> = {
  404: { code: 'not_found', message: 'No resource exists at this address.' },
  413: { code: 'payload_too_large', message: 'The request body is too large.' },
  415: { code: 'unsupported_media_type', message: 'The request body must be JSON.' },
};

const BAD_REQUEST: FrameworkError = { code: 'bad_request', message: 'The request is malformed.' };

const UNEXPECTED = appError('internal_error', 'An unexpected error occurred.');

/**
 * The expected failure an exception stands for, or `null` for a defect. Besides our own
 * `AppErrorException`, only client errors of NestJS (`HttpException`) and Fastify (`FST_*` codes)
 * count: a status code on any other error is not evidence that the client was at fault.
 */
export function toAppError(exception: unknown): AppError | null {
  if (exception instanceof AppErrorException) return exception.error;
  const status = frameworkStatus(exception);
  if (status === null || status < 400 || status > 499) return null;
  const known = FRAMEWORK_ERRORS[status] ?? BAD_REQUEST;
  return appError(known.code, known.message);
}

function frameworkStatus(exception: unknown): number | null {
  if (exception instanceof HttpException) return exception.getStatus();
  if (
    exception instanceof Error &&
    'code' in exception &&
    typeof exception.code === 'string' &&
    exception.code.startsWith('FST_') &&
    'statusCode' in exception &&
    typeof exception.statusCode === 'number'
  ) {
    return exception.statusCode;
  }
  return null;
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  readonly #typeBaseUrl: string;
  readonly #logger: Logger;
  readonly #errors: ErrorReporter;

  constructor(
    @Inject(API_ENV) env: ApiEnv,
    @Inject(LOGGER) logger: Logger,
    @Inject(ERROR_REPORTER) errors: ErrorReporter,
  ) {
    this.#typeBaseUrl = `https://docs.${env.PLATFORM_DOMAIN}/errors`;
    this.#logger = logger;
    this.#errors = errors;
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const expected = toAppError(exception);
    if (expected === null) this.#reportDefect(exception, request);
    const problem = toProblem(expected ?? UNEXPECTED, {
      requestId: request.id,
      typeBaseUrl: this.#typeBaseUrl,
    });
    if (reply.sent) return;
    if (expected !== null) void reply.headers(problemHeaders(expected));
    const extras = exception instanceof AppErrorException ? exception.extras : {};
    if (extras.headers !== undefined) void reply.headers(extras.headers);
    void reply
      .status(problem.status)
      .type(PROBLEM_CONTENT_TYPE)
      .send(JSON.stringify({ ...problem, ...extras.body }));
  }

  #reportDefect(exception: unknown, request: FastifyRequest): void {
    this.#logger.error({ event: 'http.unexpected_error', err: exception }, 'Unexpected error');
    // The filter runs in the request's context: the active span is the request's server span.
    trace.getActiveSpan()?.recordException(toSafeError(exception));
    const correlation = currentCorrelation();
    this.#errors.report(exception, {
      tags: {
        route: request.routeOptions.url,
        method: request.method,
        requestId: request.id,
        storeId: correlation.storeId,
      },
      traceId: correlation.traceId,
      spanId: correlation.spanId,
    });
  }
}
