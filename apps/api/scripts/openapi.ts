// `pnpm openapi`: writes the OpenAPI 3.1 document of each surface that has routes to
// apps/api/dist/openapi/<surface>.json (API design §12). Node.js runs this file directly.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildOpenApiDocuments, ROUTE_CONTRACTS } from '@sb/contracts';

import { readPackageVersion } from '../src/runtime/version.ts';

const directory = new URL('../dist/openapi/', import.meta.url);
mkdirSync(directory, { recursive: true });

const documents = buildOpenApiDocuments(ROUTE_CONTRACTS, { version: readPackageVersion() });
for (const [surface, document] of Object.entries(documents)) {
  const file = new URL(`${surface}.json`, directory);
  writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`);
  process.stdout.write(`${fileURLToPath(file)}\n`);
}
