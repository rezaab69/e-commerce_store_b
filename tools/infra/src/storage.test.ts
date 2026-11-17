import { CreateBucketCommand, PutBucketCorsCommand } from '@aws-sdk/client-s3';
import { validateEnv } from '@sb/config/env';
import { describe, expect, it } from 'vitest';
import { infraEnvSchema } from './env.ts';
import { type StorageClient, bootstrapStorage, createStorageClient } from './storage.ts';

const config = validateEnv(infraEnvSchema, {});

function fakeClient(failCreateWith?: string): { client: StorageClient; sent: unknown[] } {
  const sent: unknown[] = [];
  const client = {
    send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (command instanceof CreateBucketCommand && failCreateWith !== undefined) {
        return Promise.reject(Object.assign(new Error(failCreateWith), { name: failCreateWith }));
      }
      return Promise.resolve({});
    },
  };
  return { client, sent };
}

describe('bootstrapStorage', () => {
  it('creates the private bucket and allows browser uploads from the configured origins', async () => {
    const { client, sent } = fakeClient();
    await expect(bootstrapStorage(client, config)).resolves.toBe(
      'bucket storebuilder-media; browser uploads allowed from http://localhost:5173',
    );
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBeInstanceOf(CreateBucketCommand);
    expect((sent[0] as CreateBucketCommand).input).toEqual({ Bucket: 'storebuilder-media' });
    expect(sent[1]).toBeInstanceOf(PutBucketCorsCommand);
    expect((sent[1] as PutBucketCorsCommand).input).toEqual({
      Bucket: 'storebuilder-media',
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: ['http://localhost:5173'],
            AllowedMethods: ['PUT', 'GET', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    });
  });

  it('accepts a bucket that already exists and still applies the CORS rule', async () => {
    const { client, sent } = fakeClient('BucketAlreadyOwnedByYou');
    await expect(bootstrapStorage(client, config)).resolves.toContain('storebuilder-media');
    expect(sent[1]).toBeInstanceOf(PutBucketCorsCommand);
  });

  it('reports any other failure', async () => {
    const { client } = fakeClient('AccessDenied');
    await expect(bootstrapStorage(client, config)).rejects.toThrow('AccessDenied');
  });
});

describe('createStorageClient', () => {
  it('talks to the local emulator with path-style addressing', async () => {
    const client = createStorageClient(config);
    try {
      expect(client.config.forcePathStyle).toBe(true);
      expect(await client.config.region()).toBe('us-east-1');
      const endpoint = await client.config.endpoint?.();
      expect(
        `${endpoint?.protocol ?? ''}//${endpoint?.hostname ?? ''}:${String(endpoint?.port)}`,
      ).toBe('http://localhost:9000');
    } finally {
      client.destroy();
    }
  });
});
