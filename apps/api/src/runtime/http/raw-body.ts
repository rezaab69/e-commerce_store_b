// The body of an inbound webhook as it was sent (API design §5): a provider signs its bytes, so the
// signature is checked over them and not over JSON written again. Only routes of the `webhooks`
// surface keep it.
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { surfaceOfPath } from '@sb/contracts';
import { invariant } from '@sb/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';

const bodies = new WeakMap<FastifyRequest, Buffer>();

/** Fastify's own JSON parser, with its defences, which also keeps the bytes for webhooks. */
export function installJsonParser(fastify: FastifyInstance): void {
  const parse = fastify.getDefaultJsonParser('error', 'error');
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser<Buffer>(
    'application/json',
    { parseAs: 'buffer' },
    (request, body, done) => {
      if (surfaceOfPath(request.routeOptions.url ?? '') === 'webhooks') bodies.set(request, body);
      void parse(request, body.toString('utf8'), done);
    },
  );
}

/** The bytes of a webhook's body. */
export const RawBody = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const body = bodies.get(context.switchToHttp().getRequest<FastifyRequest>());
  invariant(body !== undefined, '@RawBody() is only available on a webhook with a body');
  return body;
});
