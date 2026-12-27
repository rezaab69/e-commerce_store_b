// Object storage on any S3-compatible service (system architecture §13; tech stack §3.7), shared by
// the modules that keep files: media, and the bulk module's imports and exports. Each module
// declares the part it uses as its own port. URLs are signed with the client of the address
// browsers use, which may differ from the address the processes reach the service at; signing
// needs no network. An upload URL signs `content-type` and `content-length`, so storage refuses an
// upload of another type or size than the slot's.
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { invariant } from '@sb/core';

export interface S3StorageSettings {
  /** Where the processes reach the service. */
  readonly endpoint: string;
  /** Where browsers reach it, for upload and download URLs; the endpoint when not set. */
  readonly publicEndpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Path-style addressing (`<endpoint>/<bucket>/<key>`), which RustFS requires. */
  readonly forcePathStyle: boolean;
}

/** Where a browser puts a file: a pre-signed URL and the headers it was signed with. */
export interface UploadTarget {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** A file written in parts as it is produced; nothing is visible until `finish`. */
export interface ObjectWriter {
  write(bytes: Uint8Array): Promise<void>;
  /** Stores the object; the writer is done. */
  finish(): Promise<void>;
  /** Discards what was sent; the writer is done. */
  abort(): Promise<void>;
}

/** `DeleteObjects` takes at most this many keys. */
const DELETE_BATCH = 1_000;

/** Every part of a multipart upload but the last is at least 5 MiB; parts are sent at 8 MiB. */
const PART_BYTES = 8 * 1024 * 1024;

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

/** `filename` for a `Content-Disposition` header: printable ASCII, no quote or backslash. */
function dispositionOf(filename: string): string {
  const ascii = Array.from(filename)
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code >= 0x20 && code < 0x7f && character !== '"' && character !== '\\'
        ? character
        : '_';
    })
    .join('');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function concat(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

export class S3ObjectStorage {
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

  /** A URL that downloads the object as `filename` until it expires; signed locally. */
  downloadUrl(key: string, filename: string, expiresInSeconds: number): Promise<string> {
    return getSignedUrl(
      this.#signer,
      new GetObjectCommand({
        Bucket: this.#bucket,
        Key: key,
        ResponseContentDisposition: dispositionOf(filename),
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** The object's bytes, at most `maxBytes + 1` (one more tells it is too large); `null` if absent. */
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

  /** The object's size and its bytes as they arrive; `null` if absent. */
  async stream(
    key: string,
  ): Promise<{ readonly byteSize: number; readonly body: AsyncIterable<Uint8Array> } | null> {
    try {
      const object = await this.#client.send(
        new GetObjectCommand({ Bucket: this.#bucket, Key: key }),
      );
      const body =
        object.Body === undefined
          ? new ReadableStream<Uint8Array>({
              start: (controller) => {
                controller.close();
              },
            })
          : object.Body.transformToWebStream();
      return { byteSize: object.ContentLength ?? 0, body };
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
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

  /**
   * Writes an object of any size in parts, holding at most one part in memory. A file smaller than
   * one part is written in one request when it finishes.
   */
  writer(key: string, contentType: string): ObjectWriter {
    const client = this.#client;
    const bucket = this.#bucket;
    let buffered: Uint8Array[] = [];
    let bufferedBytes = 0;
    let uploadId: string | null = null;
    const parts: { ETag: string; PartNumber: number }[] = [];

    const sendPart = async (): Promise<void> => {
      if (uploadId === null) {
        const created = await client.send(
          new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
        );
        if (created.UploadId === undefined) throw new Error('Storage gave no upload id');
        uploadId = created.UploadId;
      }
      const partNumber = parts.length + 1;
      const sent = await client.send(
        new UploadPartCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber,
          Body: concat(buffered, bufferedBytes),
        }),
      );
      if (sent.ETag === undefined) throw new Error('Storage gave no part tag');
      parts.push({ ETag: sent.ETag, PartNumber: partNumber });
      buffered = [];
      bufferedBytes = 0;
    };

    return {
      write: async (bytes) => {
        buffered.push(bytes);
        bufferedBytes += bytes.length;
        if (bufferedBytes >= PART_BYTES) await sendPart();
      },
      finish: async () => {
        if (uploadId === null) {
          await this.write(key, concat(buffered, bufferedBytes), contentType);
          return;
        }
        if (bufferedBytes > 0) await sendPart();
        await client.send(
          new CompleteMultipartUploadCommand({
            Bucket: bucket,
            Key: key,
            UploadId: uploadId,
            MultipartUpload: { Parts: parts },
          }),
        );
      },
      abort: async () => {
        buffered = [];
        if (uploadId !== null) {
          await client.send(
            new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }),
          );
        }
      },
    };
  }

  /** Deletes the objects; one that is already gone is no error. */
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

  /** Deletes every object whose key starts with `prefix`, which ends with a slash. */
  async removeUnder(prefix: string): Promise<void> {
    invariant(/^stores\/[^/]+\/$/.test(prefix), 'Only the folder of a store is deleted whole');
    for (;;) {
      const page = await this.#client.send(
        new ListObjectsV2Command({ Bucket: this.#bucket, Prefix: prefix, MaxKeys: DELETE_BATCH }),
      );
      const keys = (page.Contents ?? []).flatMap(({ Key }) => (Key === undefined ? [] : [Key]));
      if (keys.length === 0) return;
      // From the start again: what was listed is gone.
      await this.remove(keys);
    }
  }

  close(): void {
    this.#client.destroy();
    if (this.#signer !== this.#client) this.#signer.destroy();
  }
}

/** The settings of the storage the API's environment names. */
export function storageSettingsOf(env: {
  readonly STORAGE_ENDPOINT: string;
  readonly STORAGE_PUBLIC_ENDPOINT?: string | undefined;
  readonly STORAGE_REGION: string;
  readonly STORAGE_BUCKET: string;
  readonly STORAGE_ACCESS_KEY_ID: string;
  readonly STORAGE_SECRET_ACCESS_KEY: string;
  readonly STORAGE_FORCE_PATH_STYLE: boolean;
}): S3StorageSettings {
  return {
    endpoint: env.STORAGE_ENDPOINT,
    publicEndpoint: env.STORAGE_PUBLIC_ENDPOINT ?? env.STORAGE_ENDPOINT,
    region: env.STORAGE_REGION,
    bucket: env.STORAGE_BUCKET,
    accessKeyId: env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
    forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
  };
}
