// The media library end to end (P2-WP1 Verify): HTTP into the API, the file put straight into
// object storage with the pre-signed URL, inspection by the worker, delivery by imgproxy, and the
// nightly cleanup, with PostgreSQL, Valkey, RustFS and imgproxy in containers. Tables are read as
// the system role to see what the API stored; the bucket is read with the storage's credentials.
import { setTimeout as sleep } from 'node:timers/promises';

import { GetObjectCommand, NoSuchKey, S3Client } from '@aws-sdk/client-s3';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { Queue } from 'bullmq';
import { imageSize } from 'image-size';
import type { TestMediaServices } from '@sb/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { QUEUE_PREFIX, queueConnection } from '../../runtime/queue/job.ts';
import {
  JPEG_IMAGE,
  pngImage,
  SAFE_SVG,
  SCRIPT_MARKERS,
  SCRIPTED_SVGS,
  SPOOFED_FILES,
} from './test-support/corpus.ts';

interface MediaBody {
  readonly id: string;
  readonly status: string;
  readonly failureReason: string | null;
  readonly filename: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly alt: string | null;
  readonly image: {
    readonly thumbnailUrl: string;
    readonly sizes: { readonly width: number; readonly url: string }[];
  } | null;
  readonly version: number;
}

interface UploadBody {
  readonly media: MediaBody;
  readonly upload: {
    readonly method: string;
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly expiresAt: string;
  };
}

const services = inject('testServices');
const media: TestMediaServices = (() => {
  if (services.media === undefined) throw new Error('The media services were not started');
  return services.media;
})();

let harness: Harness;
let system: Pool;
let s3: S3Client;
let merchant: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: services.database.system });
  s3 = new S3Client({
    endpoint: media.storageUrl,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: media.accessKeyId, secretAccessKey: media.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  merchant = await harness.merchantWithStore('media');
});

afterAll(async () => {
  s3.destroy();
  await harness.close();
  await system.end();
});

function path(suffix = ''): string {
  return `/admin/v1/stores/${merchant.storeId}/media${suffix}`;
}

async function requestSlot(bytes: Uint8Array, contentType: string, filename: string) {
  const reply = await harness.call('POST', path('/uploads'), {
    cookie: merchant.cookie,
    body: { filename, contentType, byteSize: bytes.length },
  });
  expect(reply.status, reply.text).toBe(201);
  return reply.body as unknown as UploadBody;
}

/** A slot, the PUT a browser makes, the confirmation, and the wait for inspection. */
async function uploadFile(
  bytes: Uint8Array,
  contentType: string,
  filename: string,
): Promise<MediaBody> {
  const slot = await requestSlot(bytes, contentType, filename);
  const put = await fetch(slot.upload.url, {
    method: slot.upload.method,
    headers: slot.upload.headers,
    body: bytes,
  });
  expect(put.status, await put.text()).toBe(200);
  const confirmed = await harness.call('POST', path(`/${slot.media.id}/complete`), {
    cookie: merchant.cookie,
  });
  expect(confirmed.status, confirmed.text).toBe(202);
  expect((confirmed.body as unknown as MediaBody).status).toBe('processing');
  return settled(slot.media.id);
}

/** The media once the worker has inspected it. */
async function settled(id: string): Promise<MediaBody> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const reply = await harness.call('GET', path(`/${id}`), { cookie: merchant.cookie });
    const body = reply.body as unknown as MediaBody;
    if (body.status === 'ready' || body.status === 'failed') return body;
    await sleep(100);
  }
  throw new Error(`media ${id} was not inspected`);
}

async function storedObject(key: string): Promise<Buffer | null> {
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: media.bucket, Key: key }));
    return Buffer.from((await object.Body?.transformToByteArray()) ?? []);
  } catch (error) {
    if (error instanceof NoSuchKey) return null;
    throw error;
  }
}

function uuidOf(typeId: string): string {
  const decoded = decodeTypeId(ID_PREFIXES.media, typeId);
  if (!decoded.ok) throw new Error(`not a media id: ${typeId}`);
  return decoded.value;
}

async function keyOf(id: string): Promise<string> {
  const { rows } = await system.query<{ storage_key: string }>(
    'select storage_key from tenant.media where id = $1',
    [uuidOf(id)],
  );
  const [row] = rows;
  if (row === undefined) throw new Error(`no row for ${id}`);
  return row.storage_key;
}

async function usage(): Promise<{ byte_size: string; media_count: number } | undefined> {
  const { rows } = await system.query<{ byte_size: string; media_count: number }>(
    'select byte_size, media_count from tenant.media_storage_usage where store_id = $1',
    [merchant.storeUuid],
  );
  return rows[0];
}

describe('uploads (P2-WP1 Verify)', () => {
  it('go straight to private storage, are inspected and render in several sizes', async () => {
    const original = pngImage(700, 500);

    const ready = await uploadFile(original, 'image/png', 'Desk lamp.png');

    expect(ready).toMatchObject({
      status: 'ready',
      failureReason: null,
      filename: 'Desk lamp.png',
      mimeType: 'image/png',
      byteSize: original.length,
      width: 700,
      height: 500,
    });
    const image = ready.image;
    expect(image?.sizes.map((size) => size.width)).toEqual([320, 640]);
    for (const size of image?.sizes ?? []) {
      const rendered = await fetch(size.url);
      expect(rendered.status).toBe(200);
      expect(rendered.headers.get('content-type')).toBe('image/webp');
      const dimensions = imageSize(Buffer.from(await rendered.arrayBuffer()));
      expect(dimensions).toMatchObject({ type: 'webp', width: size.width });
      expect(dimensions.height).toBe(Math.round((size.width * 500) / 700));
    }
    const thumbnail = await fetch(image?.thumbnailUrl ?? '');
    expect(imageSize(Buffer.from(await thumbnail.arrayBuffer()))).toMatchObject({
      width: 320,
      height: 320,
    });
    expect(await usage()).toEqual({ byte_size: String(original.length), media_count: 1 });
    // Its color on average, told by imgproxy (P3.8.4): the test image's blue is 128 throughout.
    const { rows } = await system.query<{ placeholder_color: string | null }>(
      'select placeholder_color from tenant.media where store_id = $1',
      [merchant.storeUuid],
    );
    const color = rows[0]?.placeholder_color ?? '';
    expect(color).toMatch(/^#[0-9a-f]{6}$/);
    expect(Math.abs(Number.parseInt(color.slice(5), 16) - 128)).toBeLessThanOrEqual(2);
  });

  it('cannot be put with another type or size than the slot’s', async () => {
    const bytes = pngImage(4, 4);
    const slot = await requestSlot(bytes, 'image/png', 'a.png');

    const otherType = await fetch(slot.upload.url, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/html' },
      body: bytes,
    });
    const otherSize = await fetch(slot.upload.url, {
      method: 'PUT',
      headers: slot.upload.headers,
      body: Buffer.concat([bytes, Buffer.from('<script>')]),
    });

    expect(otherType.status).toBe(403);
    expect(otherSize.status).toBe(403);
    expect(await storedObject(await keyOf(slot.media.id))).toBeNull();
  });

  it('keep originals private and deliver only through signed URLs', async () => {
    const ready = await uploadFile(JPEG_IMAGE, 'image/jpeg', 'tiny.jpg');
    const key = await keyOf(ready.id);
    const sizeUrl = ready.image?.sizes[0]?.url ?? '';

    const anonymous = await fetch(`${media.storageUrl}/${media.bucket}/${key}`);
    const tampered = await fetch(sizeUrl.replace('rs:fit:', 'rs:fill:'));
    const original = await fetch(`${media.imgproxyUrl}/unsafe/plain/s3://${media.bucket}/${key}`);

    expect(anonymous.status).toBe(403);
    expect(tampered.status).toBe(403);
    expect(original.status).toBe(403);
    expect((await fetch(sizeUrl)).status).toBe(200);
  });

  it('sanitize a scripted SVG and render it rasterized', async () => {
    const svg = Buffer.from(
      SAFE_SVG.replace(
        '</svg>',
        `${Object.values(SCRIPTED_SVGS)
          .join('')
          .replaceAll(/<\/?svg[^>]*>/g, '')}</svg>`,
      ),
    );

    const ready = await uploadFile(svg, 'image/svg+xml', 'lamp.svg');

    expect(ready).toMatchObject({ status: 'ready', mimeType: 'image/svg+xml', width: 40 });
    const stored = (await storedObject(await keyOf(ready.id)))?.toString('utf8') ?? '';
    expect(stored).toContain('<linearGradient id="g">');
    for (const marker of SCRIPT_MARKERS) {
      expect(stored.toLowerCase()).not.toContain(marker.toLowerCase());
    }
    const rendered = await fetch(ready.image?.sizes[0]?.url ?? '');
    expect(rendered.headers.get('content-type')).toBe('image/webp');
    expect(imageSize(Buffer.from(await rendered.arrayBuffer())).width).toBe(320);
  });

  it('refuse a type-spoofed file and remove it from storage', async () => {
    const page = SPOOFED_FILES['HTML page'] ?? Buffer.alloc(0);

    const failed = await uploadFile(page, 'image/png', 'innocent.png');

    expect(failed).toMatchObject({
      status: 'failed',
      failureReason: 'unsupported_type',
      image: null,
    });
    expect(await storedObject(await keyOf(failed.id))).toBeNull();
  });

  it('refuse a decompression bomb by its dimensions', async () => {
    const bomb = pngImage(2, 2, { width: 30_000, height: 30_000 });
    const failed = await uploadFile(bomb, 'image/png', 'bomb.png');
    expect(failed).toMatchObject({ status: 'failed', failureReason: 'dimensions_too_large' });
  });
});

describe('the library (MED-003)', () => {
  it('lists, searches, describes and deletes, with If-Match', async () => {
    const ready = await uploadFile(pngImage(10, 10), 'image/png', 'Searchable brass.png');
    const before = await usage();

    const found = await harness.call('GET', `${path()}?q=BRASS&status=ready`, {
      cookie: merchant.cookie,
    });
    expect((found.body.data as MediaBody[]).map((item) => item.id)).toEqual([ready.id]);

    const withoutVersion = await harness.call('PATCH', path(`/${ready.id}`), {
      cookie: merchant.cookie,
      body: { alt: 'A brass lamp' },
    });
    expect(withoutVersion.status).toBe(428);
    const described = await harness.call('PATCH', path(`/${ready.id}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(ready.version)}"` },
      body: { alt: 'A brass lamp', focalPoint: { x: 0.2, y: 0.8 } },
    });
    expect(described.status, described.text).toBe(200);
    const updated = described.body as unknown as MediaBody;
    expect(updated).toMatchObject({ alt: 'A brass lamp', focalPoint: { x: 0.2, y: 0.8 } });
    expect(updated.image?.thumbnailUrl).toContain('/g:fp:0.2:0.8/');

    const stale = await harness.call('DELETE', path(`/${ready.id}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(ready.version)}"` },
    });
    expect(stale.status).toBe(412);
    const deleted = await harness.call('DELETE', path(`/${ready.id}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(updated.version)}"` },
    });
    expect(deleted.status, deleted.text).toBe(204);
    const gone = await harness.call('GET', path(`/${ready.id}`), { cookie: merchant.cookie });
    expect(gone.status).toBe(404);
    expect(await usage()).toEqual({
      byte_size: String(Number(before?.byte_size) - ready.byteSize),
      media_count: (before?.media_count ?? 0) - 1,
    });
  });

  it('pages with a cursor that belongs to its sort', async () => {
    const first = await harness.call('GET', `${path()}?limit=1&sort=filename`, {
      cookie: merchant.cookie,
    });
    const page = first.body.page as { nextCursor: string | null };
    expect(page.nextCursor).not.toBeNull();
    const second = await harness.call(
      'GET',
      `${path()}?limit=1&sort=filename&cursor=${page.nextCursor ?? ''}`,
      { cookie: merchant.cookie },
    );
    const other = await harness.call('GET', `${path()}?limit=1&cursor=${page.nextCursor ?? ''}`, {
      cookie: merchant.cookie,
    });

    const [a] = first.body.data as MediaBody[];
    const [b] = second.body.data as MediaBody[];
    expect(a?.filename.localeCompare(b?.filename ?? '')).toBeLessThanOrEqual(0);
    expect(a?.id).not.toBe(b?.id);
    expect(other.status).toBe(422);
  });
});

describe('the cleanup job (P2.1.5)', () => {
  it('removes a deleted file from storage and its row, in the worker', async () => {
    const ready = await uploadFile(pngImage(5, 5), 'image/png', 'old.png');
    const key = await keyOf(ready.id);
    const id = uuidOf(ready.id);
    const deleted = await harness.call('DELETE', path(`/${ready.id}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(ready.version)}"` },
    });
    expect(deleted.status).toBe(204);
    expect(await storedObject(key)).not.toBeNull();

    const queue = new Queue('media', {
      connection: queueConnection(harness.env, 'sb-test-media'),
      prefix: QUEUE_PREFIX,
    });
    try {
      await queue.add('media.cleanup', { storeId: merchant.storeUuid, data: {} });
    } finally {
      await queue.close();
    }

    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rowCount } = await system.query('select 1 from tenant.media where id = $1', [id]);
      if (rowCount === 0) break;
      await sleep(100);
    }
    const { rowCount } = await system.query('select 1 from tenant.media where id = $1', [id]);
    expect(rowCount).toBe(0);
    expect(await storedObject(key)).toBeNull();
  });
});
