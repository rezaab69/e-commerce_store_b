// Object storage (RustFS) and imgproxy for integration tests of media (P2-WP1), on a network of
// their own so that imgproxy reads originals from the storage as in `pnpm infra:up`. Opt-in:
// only test runs that upload files start them (`createTestServicesSetup(prepare, { media: true })`).
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { GenericContainer, Network, type StartedTestContainer, Wait } from 'testcontainers';

import { IMGPROXY_IMAGE, STORAGE_IMAGE } from './images.ts';

/** Where the media services answer, and the credentials and keys of the test run. */
export interface TestMediaServices {
  /** The S3 endpoint, from the host. */
  readonly storageUrl: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** imgproxy, from the host. */
  readonly imgproxyUrl: string;
  readonly imgproxyKey: string;
  readonly imgproxySalt: string;
}

const CREDENTIALS = { accessKeyId: 'sb-test-storage', secretAccessKey: 'sb-test-storage-secret' };
const BUCKET = 'storebuilder-media-test';
const IMGPROXY_KEY = '00112233445566778899aabbccddeeff'.repeat(2); // gitleaks:allow -- a test key
const IMGPROXY_SALT = 'ffeeddccbbaa99887766554433221100'.repeat(2);

/** Starts both services and creates the private bucket; `stop` removes them and their data. */
export async function startMediaServices(): Promise<
  TestMediaServices & { stop: () => Promise<void> }
> {
  const network = await new Network().start();
  const containers: StartedTestContainer[] = [];
  try {
    const storage = await new GenericContainer(STORAGE_IMAGE)
      .withNetwork(network)
      .withNetworkAliases('storage')
      .withEnvironment({
        RUSTFS_ACCESS_KEY: CREDENTIALS.accessKeyId,
        RUSTFS_SECRET_KEY: CREDENTIALS.secretAccessKey,
        RUSTFS_VOLUMES: '/data',
        RUSTFS_ADDRESS: ':9000',
      })
      // RustFS runs as uid 10001 and needs to own its data directory.
      .withTmpFs({ '/data': 'rw,uid=10001,gid=10001' })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp('/health/ready', 9000))
      .start();
    containers.push(storage);
    const storageUrl = `http://${storage.getHost()}:${String(storage.getMappedPort(9000))}`;

    const client = new S3Client({
      endpoint: storageUrl,
      region: 'us-east-1',
      forcePathStyle: true,
      credentials: CREDENTIALS,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    try {
      await client.send(new CreateBucketCommand({ Bucket: BUCKET }));
    } finally {
      client.destroy();
    }

    const imgproxy = await new GenericContainer(IMGPROXY_IMAGE)
      .withNetwork(network)
      .withEnvironment({
        IMGPROXY_KEY,
        IMGPROXY_SALT,
        IMGPROXY_USE_S3: 'true',
        IMGPROXY_S3_ENDPOINT: 'http://storage:9000',
        IMGPROXY_S3_ENDPOINT_USE_PATH_STYLE: 'true',
        IMGPROXY_S3_ALLOWED_BUCKETS: BUCKET,
        IMGPROXY_ALLOWED_SOURCES: `s3://${BUCKET}/`,
        AWS_ACCESS_KEY_ID: CREDENTIALS.accessKeyId,
        AWS_SECRET_ACCESS_KEY: CREDENTIALS.secretAccessKey,
        AWS_REGION: 'us-east-1',
      })
      .withExposedPorts(8080)
      .withWaitStrategy(Wait.forHttp('/health', 8080))
      .start();
    containers.push(imgproxy);

    return {
      storageUrl,
      bucket: BUCKET,
      ...CREDENTIALS,
      imgproxyUrl: `http://${imgproxy.getHost()}:${String(imgproxy.getMappedPort(8080))}`,
      imgproxyKey: IMGPROXY_KEY,
      imgproxySalt: IMGPROXY_SALT,
      stop: async () => {
        await Promise.all(containers.map((container) => container.stop()));
        await network.stop();
      },
    };
  } catch (error) {
    await Promise.all(containers.map((container) => container.stop()));
    await network.stop();
    throw error;
  }
}
