// The body of an inbound webhook as it was sent (API design §5): a provider signs its bytes, so the
// signature is checked over them and not over JSON written again. Only routes of the `webhooks`
// surface keep it.
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { surfaceOfPath } from '@sb/contracts';
import { invariant } from '@sb/core';
import { errorCodes, type FastifyInstance, type FastifyRequest } from 'fastify';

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

/**
 * Forms, for the token endpoint of apps alone (RFC 6749 §4.1.3): anywhere else a page of another site
 * could send one, so it stays refused.
 */
export function installFormParser(fastify: FastifyInstance): void {
  fastify.addContentTypeParser<string>(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (request, body, done) => {
      if (surfaceOfPath(request.routeOptions.url ?? '') !== 'oauth') {
        const type = request.headers['content-type'];
        done(new errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE(type), undefined);
        return;
      }
      done(null, Object.fromEntries(new URLSearchParams(body)));
    },
  );
}

/** The bytes of a webhook's body. */
export const RawBody = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const body = bodies.get(context.switchToHttp().getRequest<FastifyRequest>());
  invariant(body !== undefined, '@RawBody() is only available on a webhook with a body');
  return body;
});
