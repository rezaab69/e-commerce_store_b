// The human-readable API reference, served outside production (API design §12): Scalar, rendering
// the OpenAPI documents generated from the contracts. The plugin serves its own script; nothing
// is loaded from a third-party host.
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  API_SURFACE_NAMES,
  API_SURFACES,
  buildOpenApiDocuments,
  type RouteContract,
} from '@sb/contracts';
import scalarApiReference from '@scalar/fastify-api-reference';

export const REFERENCE_PREFIX = '/reference';

export async function registerReferenceUi(
  app: NestFastifyApplication,
  contracts: readonly RouteContract[],
  version: string,
): Promise<void> {
  const documents = buildOpenApiDocuments(contracts, { version });
  const sources = API_SURFACE_NAMES.flatMap((surface) => {
    const content = documents[surface];
    return content === undefined
      ? []
      : [{ title: API_SURFACES[surface].title, slug: surface, content }];
  });
  await app.register(scalarApiReference, {
    routePrefix: REFERENCE_PREFIX,
    logLevel: 'silent',
    configuration: { pageTitle: 'StoreBuilder API reference', sources },
  });
}
