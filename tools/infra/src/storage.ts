import { CreateBucketCommand, PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import type { InfraEnv } from './env.ts';

export type StorageClient = Pick<S3Client, 'send'>;

/** An S3 client for the local emulator, which supports path-style addressing only. */
export function createStorageClient(config: InfraEnv): S3Client {
  return new S3Client({
    endpoint: `http://localhost:${config.SB_STORAGE_PORT}`,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.SB_STORAGE_ACCESS_KEY,
      secretAccessKey: config.SB_STORAGE_SECRET_KEY,
    },
    // Checksums only where S3 requires them: S3-compatible stores differ in which they accept.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/**
 * Creates the media bucket if it is missing and (re)applies its CORS rule, which lets the admin
 * upload originals straight from the browser with pre-signed URLs (system architecture §12).
 * The bucket stays private: originals are read only through signed requests and imgproxy.
 */
export async function bootstrapStorage(
  client: StorageClient,
  config: Pick<InfraEnv, 'SB_STORAGE_BUCKET' | 'SB_STORAGE_CORS_ORIGINS'>,
): Promise<string> {
  const bucket = config.SB_STORAGE_BUCKET;
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (error) {
    if (!(error instanceof Error && error.name === 'BucketAlreadyOwnedByYou')) throw error;
  }
  const origins = [...config.SB_STORAGE_CORS_ORIGINS];
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: origins,
            AllowedMethods: ['PUT', 'GET', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
  return `bucket ${bucket}; browser uploads allowed from ${origins.join(', ')}`;
}
