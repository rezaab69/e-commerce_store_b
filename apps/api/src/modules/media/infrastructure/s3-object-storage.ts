// `ObjectStorage` on any S3-compatible service (system architecture §13; tech stack §3.7). Upload
// URLs are signed with the client of the address browsers use, which may differ from the address
// the processes reach the service at; signing needs no network. The URL signs `content-type` and
// `content-length`, so storage refuses an upload of another type or size than the slot's.
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import type { ObjectStorage, UploadTarget } from '../application/ports.ts';

export interface S3StorageSettings {
  /** Where the processes reach the service. */
  readonly endpoint: string;
  /** Where browsers reach it, for upload URLs; the endpoint when not set. */
  readonly publicEndpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Path-style addressing (`<endpoint>/<bucket>/<key>`), which RustFS requires. */
  readonly forcePathStyle: boolean;
}

/** `DeleteObjects` takes at most this many keys. */
const DELETE_BATCH = 1_000;

function clientFor(settings: S3StorageSettings, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: settings.region,
    forcePathStyle: settings.forcePathStyle,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    // Recent SDKs add checksum headers to every request; S3-compatible services need not
    // support them, and a pre-signed upload must not require them (tech stack §3.7).
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 3,
  });
}

export class S3ObjectStorage implements ObjectStorage {
  readonly #client: S3Client;
  readonly #signer: S3Client;
  readonly #bucket: string;

  constructor(settings: S3StorageSettings) {
    this.#client = clientFor(settings, settings.endpoint);
    this.#signer =
      settings.publicEndpoint === settings.endpoint
        ? this.#client
        : clientFor(settings, settings.publicEndpoint);
    this.#bucket = settings.bucket;
  }

  async uploadTarget(
    key: string,
    contentType: string,
    byteSize: number,
    expiresInSeconds: number,
  ): Promise<UploadTarget> {
    const url = await getSignedUrl(
      this.#signer,
      new PutObjectCommand({
        Bucket: this.#bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: byteSize,
      }),
      { expiresIn: expiresInSeconds, signableHeaders: new Set(['content-type', 'content-length']) },
    );
    // Browsers set Content-Length themselves from the body; the client sends the type.
    return { url, headers: { 'Content-Type': contentType } };
  }

  async read(key: string, maxBytes: number): Promise<Uint8Array | null> {
    try {
      const object = await this.#client.send(
        new GetObjectCommand({
          Bucket: this.#bucket,
          Key: key,
          Range: `bytes=0-${String(maxBytes)}`,
        }),
      );
      return object.Body === undefined
        ? new Uint8Array()
        : await object.Body.transformToByteArray();
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      // An empty object has no byte 0: the range cannot be satisfied.
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 416) {
        return new Uint8Array();
      }
      throw error;
    }
  }

  async write(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.#client.send(
      new PutObjectCommand({
        Bucket: this.#bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
      }),
    );
  }

  async remove(keys: readonly string[]): Promise<void> {
    for (let start = 0; start < keys.length; start += DELETE_BATCH) {
      const batch = keys.slice(start, start + DELETE_BATCH);
      const result = await this.#client.send(
        new DeleteObjectsCommand({
          Bucket: this.#bucket,
          Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
        }),
      );
      // Deleting a key that does not exist succeeds; anything listed here really failed.
      const [failed] = result.Errors ?? [];
      if (failed !== undefined) {
        throw new Error(
          `Object storage did not delete ${String(result.Errors?.length)} object(s): ${String(failed.Code)}`,
        );
      }
    }
  }

  close(): void {
    this.#client.destroy();
    if (this.#signer !== this.#client) this.#signer.destroy();
  }
}
