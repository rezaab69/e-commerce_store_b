import { defineConfig } from 'vitest/config';

// The conformance suite against the providers' own sandboxes (P4.6.8): `pnpm test:providers`. It
// calls other companies' servers, so it is run by hand, before an adapter changes or ships, and not
// by the pipeline. It sends made-up merchants and payments only.
export default defineConfig({
  test: {
    name: '@sb/api:providers',
    include: ['src/**/*.sandbox.test.ts'],
    fileParallelism: false,
  },
});
