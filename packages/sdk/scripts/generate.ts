// `pnpm gen:sdk`: writes the SDK's types and operations from the route contracts. A test compares the
// files with the contracts, so a change of the API that forgets them fails.
import { mkdirSync, writeFileSync } from 'node:fs';

import { generatedFiles } from './generated.ts';

const directory = new URL('../src/generated/', import.meta.url);
mkdirSync(directory, { recursive: true });
for (const [name, source] of Object.entries(await generatedFiles())) {
  writeFileSync(new URL(name, directory), source);
}
