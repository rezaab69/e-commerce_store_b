import { createHmac } from 'node:crypto';

import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { JPEG_IMAGE } from '../test-support/corpus.ts';
import { ImageSizeProbe } from './image-size-probe.ts';
import { ImgproxyImageTransformer } from './imgproxy-image-transformer.ts';
import { QueuedInspectionRequests } from './media-jobs.ts';

const KEY = '0123456789abcdef'.repeat(4); // gitleaks:allow -- a test key
const SALT = 'fedcba9876543210'.repeat(4);

const transformer = new ImgproxyImageTransformer({
  baseUrl: 'https://cdn.stores.example/',
  key: KEY,
  salt: SALT,
  bucket: 'media',
});

/** Splits a delivery URL into its signature and the signed path. */
function parts(url: string): { signature: string; path: string } {
  const match = /^https:\/\/cdn\.stores\.example\/([\w-]+)(\/.*)$/.exec(url);
  if (match === null) throw new Error(`unexpected URL ${url}`);
  return { signature: match[1] ?? '', path: match[2] ?? '' };
}

describe('imgproxy delivery URLs (P2.1.3)', () => {
  const source = Buffer.from('s3://media/stores/s/media/m/original').toString('base64url');

  it('resize to a width as WebP, signed over the salt and the path', () => {
    const url = transformer.url('stores/s/media/m/original', { kind: 'fit', width: 640 });
    const { signature, path } = parts(url);

    expect(path).toBe(`/rs:fit:640:0/f:webp/${source}`);
    const expected = createHmac('sha256', Buffer.from(KEY, 'hex'))
      .update(Buffer.from(SALT, 'hex'))
      .update(path)
      .digest('base64url');
    expect(signature).toBe(expected);
    expect(signature).toHaveLength(43);
  });

  it('crop around the focal point, or the centre without one', () => {
    const key = 'stores/s/media/m/original';
    expect(
      parts(
        transformer.url(key, {
          kind: 'crop',
          width: 320,
          height: 320,
          focalPoint: { x: 1 / 3, y: 0.75 },
        }),
      ).path,
    ).toBe(`/rs:fill:320:320/g:fp:0.3333:0.75/f:webp/${source}`);
    expect(
      parts(transformer.url(key, { kind: 'crop', width: 10, height: 20, focalPoint: null })).path,
    ).toBe(`/rs:fill:10:20/g:ce/f:webp/${source}`);
  });

  it('squeeze an image into one PNG pixel, for its color', () => {
    const url = transformer.sampleUrl('stores/s/media/m/original');
    const { signature, path } = parts(url);
    expect(path).toBe(`/rs:force:1:1/f:png/${source}`);
    expect(signature).toBe(
      createHmac('sha256', Buffer.from(KEY, 'hex'))
        .update(Buffer.from(SALT, 'hex'))
        .update(path)
        .digest('base64url'),
    );
  });

  it('sign each original and transformation differently', () => {
    const a = transformer.url('stores/s/media/a/original', { kind: 'fit', width: 640 });
    const b = transformer.url('stores/s/media/b/original', { kind: 'fit', width: 640 });
    const c = transformer.url('stores/s/media/a/original', { kind: 'fit', width: 320 });
    expect(new Set([parts(a).signature, parts(b).signature, parts(c).signature]).size).toBe(3);
  });
});

describe('the image probe', () => {
  const probe = new ImageSizeProbe();

  it('reports dimensions as displayed, turned by the EXIF orientation', () => {
    // The fixture's EXIF says orientation 1; 6 turns it a quarter.
    const turned = Buffer.from(JPEG_IMAGE);
    const at = turned.indexOf(Buffer.from([0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00]));
    turned[at + 8] = 6;

    expect(probe.probe(JPEG_IMAGE)).toEqual({ kind: 'image', type: 'jpg', width: 3, height: 2 });
    expect(probe.probe(turned)).toEqual({ kind: 'image', type: 'jpg', width: 2, height: 3 });
  });

  it('tells an unknown format from a broken one', () => {
    expect(probe.probe(Buffer.from('hello'))).toEqual({ kind: 'unknown' });
    expect(probe.probe(JPEG_IMAGE.subarray(0, 40))).toEqual({ kind: 'unreadable' });
  });
});

describe('inspection requests', () => {
  const store = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;
  const media = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e01' as Uuid;
  const context: StoreContext = { storeId: store, actor: { kind: 'system', task: 'test' } };

  it('queue the job for the unit’s store once the unit has committed', async () => {
    const added: { name: string; data: unknown }[] = [];
    const later: (() => Promise<void>)[] = [];
    const requests = new QueuedInspectionRequests(
      {
        name: 'media',
        add: (name, data) => {
          added.push({ name, data });
          return Promise.resolve({ id: '1' });
        },
      },
      { context, afterCommit: (work) => Promise.resolve(void later.push(work)) },
      () => undefined,
    );

    await requests.request(media);
    expect(added).toEqual([]);
    for (const work of later) await work();

    expect(added).toEqual([
      { name: 'media.inspect', data: { storeId: store, data: { mediaId: media } } },
    ]);
  });

  it('report a queue that does not answer, without failing the request', async () => {
    const failures: unknown[] = [];
    const requests = new QueuedInspectionRequests(
      { name: 'media', add: () => new Promise(() => undefined) },
      { context, afterCommit: (work) => work() },
      (error) => failures.push(error),
      10,
    );

    await expect(requests.request(media)).resolves.toBeUndefined();
    expect(failures).toHaveLength(1);
    expect(String(failures[0])).toContain('10 ms');
  });
});
