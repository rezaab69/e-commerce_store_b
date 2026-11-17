import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { POSTGRES_IMAGE, VALKEY_IMAGE } from './images.ts';

const compose = readFileSync(
  join(import.meta.dirname, '..', '..', '..', 'infra', 'docker', 'compose.yaml'),
  'utf8',
);

describe('the test images', () => {
  it('are the images of the local services', () => {
    expect(compose).toContain(`image: ${POSTGRES_IMAGE}\n`);
    expect(compose).toContain(`image: ${VALKEY_IMAGE}\n`);
  });
});
