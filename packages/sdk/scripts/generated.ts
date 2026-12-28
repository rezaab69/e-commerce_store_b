// The generated modules, from the route contracts' OpenAPI documents (API design §12).
import { buildOpenApiDocument, ROUTE_CONTRACTS } from '@sb/contracts';
import { format } from 'prettier';

import { typesOf } from './openapi-types.ts';

/** Every generated file by its name in `src/generated`, formatted as the repository is. */
export async function generatedFiles(): Promise<Readonly<Record<string, string>>> {
  const document = (surface: 'admin' | 'storefront') =>
    buildOpenApiDocument(surface, ROUTE_CONTRACTS, { version: '1' });
  const print = (source: string) =>
    format(source, { parser: 'typescript', printWidth: 100, singleQuote: true });
  return {
    'admin.ts': await print(
      typesOf(document('admin'), { scheme: 'apiToken', filledIn: ['storeId'] }),
    ),
    'storefront.ts': await print(
      typesOf(document('storefront'), { scheme: 'publishableKey', filledIn: [] }),
    ),
  };
}
