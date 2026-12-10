// Meilisearch for integration tests of search (P2-WP5). Opt-in: only test runs that index
// documents start it (`createTestServicesSetup(prepare, { search: true })`). Tests use the master
// key, which the local application key is derived from; nothing here persists.
import { GenericContainer, Wait } from 'testcontainers';

import { SEARCH_IMAGE } from './images.ts';

/** Where Meilisearch answers, and the master key of the test run. */
export interface TestSearchServices {
  readonly url: string;
  readonly masterKey: string;
}

const MASTER_KEY = 'meilisearch-test-master-key';

export async function startSearchServices(): Promise<
  TestSearchServices & { stop: () => Promise<void> }
> {
  const container = await new GenericContainer(SEARCH_IMAGE)
    .withEnvironment({
      MEILI_ENV: 'development',
      MEILI_MASTER_KEY: MASTER_KEY,
      MEILI_NO_ANALYTICS: 'true',
    })
    .withTmpFs({ '/meili_data': 'rw' })
    .withExposedPorts(7700)
    .withWaitStrategy(Wait.forHttp('/health', 7700))
    .start();
  return {
    url: `http://${container.getHost()}:${String(container.getMappedPort(7700))}`,
    masterKey: MASTER_KEY,
    stop: async () => {
      await container.stop();
    },
  };
}
