import { createHash } from 'node:crypto';

import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  AVIF_HEADER,
  ENTITY_SVG,
  GIF_IMAGE,
  JPEG_IMAGE,
  pngImage,
  SAFE_SVG,
  SCRIPT_MARKERS,
  SCRIPTED_SVGS,
  SPOOFED_FILES,
  WEBP_IMAGE,
} from '../test-support/corpus.ts';
import { type MediaTestbed, mediaTestbed, TEST_STORE } from '../test-support/testbed.ts';
import { MediaReferenceRegistry } from './references.ts';
import { createMediaUseCases, type MediaUseCases } from './use-cases.ts';

interface World {
  readonly bed: MediaTestbed;
  readonly useCases: MediaUseCases;
}

function world(): World {
  const bed = mediaTestbed();
  return { bed, useCases: createMediaUseCases(bed.deps) };
}

function valueOf<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

/** Requests a slot, "uploads" `bytes`, confirms and runs the inspection job. */
async function upload(
  { bed, useCases }: World,
  bytes: Uint8Array,
  contentType = 'image/png',
  filename = 'lamp.png',
): Promise<Uuid> {
  const slot = valueOf(
    await useCases.createUpload.execute(TEST_STORE, {
      filename,
      contentType,
      byteSize: bytes.length,
    }),
  );
  bed.storage.put(`stores/${TEST_STORE}/media/${slot.media.id}/original`, bytes, contentType);
  valueOf(await useCases.completeUpload.execute(slot.media.id));
  await useCases.inspectMedia.execute(slot.media.id, bed.inStore);
  return slot.media.id;
}

async function stored(world: World, id: Uuid) {
  return valueOf(await world.useCases.getMedia.execute(id));
}

describe('upload slots (P2.1.2)', () => {
  it('create a pending record under the store and a URL signed for its type and size', async () => {
    const { bed, useCases } = world();

    const slot = valueOf(
      await useCases.createUpload.execute(TEST_STORE, {
        filename: '../Lamps/Desk lamp.png',
        contentType: 'image/png',
        byteSize: 2_372,
      }),
    );

    const key = `stores/${TEST_STORE}/media/${slot.media.id}/original`;
    expect(slot.media).toMatchObject({
      status: 'pending',
      filename: 'Desk lamp.png',
      mimeType: 'image/png',
      byteSize: 2_372,
      storageKey: key,
      image: null,
      version: 1,
    });
    expect(slot.upload).toEqual({
      url: `https://storage.test/media/${key}?signed-for=image/png:2372`,
      headers: { 'Content-Type': 'image/png' },
      expiresAt: new Date('2026-12-08T10:15:00.000Z'),
    });
    expect(bed.repository.rows.size).toBe(1);
  });

  it('are refused for an SVG over 2 MiB, before anything is written', async () => {
    const { bed, useCases } = world();

    const result = await useCases.createUpload.execute(TEST_STORE, {
      filename: 'big.svg',
      contentType: 'image/svg+xml',
      byteSize: 2 * 1024 * 1024 + 1,
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'byteSize', code: 'too_large' }] },
    });

    expect(bed.repository.rows.size).toBe(0);
  });
});

describe('confirming an upload', () => {
  it('hands pending media to inspection once, and returns any other state unchanged', async () => {
    const { bed, useCases } = world();
    const slot = valueOf(
      await useCases.createUpload.execute(TEST_STORE, {
        filename: 'a.png',
        contentType: 'image/png',
        byteSize: 10,
      }),
    );

    const first = valueOf(await useCases.completeUpload.execute(slot.media.id));
    const again = valueOf(await useCases.completeUpload.execute(slot.media.id));

    expect(first.status).toBe('processing');
    expect(again).toEqual(first);
    expect(bed.inspections).toEqual([slot.media.id]);
  });

  it('answers not found for media of no record', async () => {
    const { useCases } = world();
    const result = await useCases.completeUpload.execute(
      '0193a9c4-0000-7000-8000-000000000001' as Uuid,
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('inspection (P2.1.2, security §6.4)', () => {
  it.each([
    ['PNG', pngImage(40, 30), 'image/png', 'image/png', 40, 30],
    ['JPEG', JPEG_IMAGE, 'image/jpeg', 'image/jpeg', 3, 2],
    ['WebP', WEBP_IMAGE, 'image/webp', 'image/webp', 3, 2],
    ['GIF', GIF_IMAGE, 'image/gif', 'image/gif', 3, 2],
    ['AVIF', AVIF_HEADER, 'image/avif', 'image/avif', 4000, 3000],
    ['JPEG declared as PNG', JPEG_IMAGE, 'image/png', 'image/jpeg', 3, 2],
  ])(
    'makes a %s ready with its real type, dimensions and checksum',
    async (_name, bytes, declared, real, width, height) => {
      const w = world();
      const id = await upload(w, bytes, declared);

      const media = await stored(w, id);
      expect(media).toMatchObject({
        status: 'ready',
        failureReason: null,
        mimeType: real,
        width,
        height,
        byteSize: bytes.length,
        checksum: createHash('sha256').update(bytes).digest('hex'),
      });
      expect(w.bed.repository.usage).toEqual({ byteSize: bytes.length, mediaCount: 1 });
    },
  );

  it('offers a thumbnail and the widths the original covers, once ready', async () => {
    const w = world();
    const id = await upload(w, pngImage(700, 10));
    const media = await stored(w, id);
    const key = media.storageKey;

    expect(media.image).toEqual({
      thumbnailUrl: `https://img.test/crop/320x320/centre/${key}`,
      sizes: [
        { width: 320, url: `https://img.test/fit/320/${key}` },
        { width: 640, url: `https://img.test/fit/640/${key}` },
      ],
    });
  });

  it('keeps the color the image service tells, and none when it cannot tell (P3.8.4)', async () => {
    const w = world();
    const colored = await stored(w, await upload(w, pngImage(4, 4)));
    w.bed.sampledColor.value = null;
    const unknown = await stored(w, await upload(w, pngImage(5, 5)));

    expect(colored).toMatchObject({ status: 'ready', placeholderColor: '#7f6a55' });
    expect(unknown).toMatchObject({ status: 'ready', placeholderColor: null });
  });

  it.each(Object.entries(SPOOFED_FILES))(
    'refuses a type-spoofed file: %s',
    async (_name, bytes) => {
      const w = world();
      const id = await upload(w, bytes, 'image/png');

      const media = await stored(w, id);
      expect(media.status).toBe('failed');
      expect(['unsupported_type', 'unreadable']).toContain(media.failureReason);
      expect(media.image).toBeNull();
      // The file is never shown, so it is removed at once.
      expect(w.bed.storage.objects.has(media.storageKey)).toBe(false);
      expect(w.bed.repository.usage).toEqual({ byteSize: 0, mediaCount: 0 });
    },
  );

  it('refuses a decompression bomb by its declared dimensions, without decoding it', async () => {
    const w = world();
    const bomb = pngImage(2, 2, { width: 100_000, height: 100_000 });

    const media = await stored(w, await upload(w, bomb));

    expect(media).toMatchObject({ status: 'failed', failureReason: 'dimensions_too_large' });
  });

  it('refuses a truncated image as unreadable', async () => {
    const w = world();
    const media = await stored(w, await upload(w, JPEG_IMAGE.subarray(0, 40), 'image/jpeg'));
    expect(media).toMatchObject({ status: 'failed', failureReason: 'unreadable' });
  });

  it('refuses a file of another size than the slot was issued for', async () => {
    const w = world();
    const slot = valueOf(
      await w.useCases.createUpload.execute(TEST_STORE, {
        filename: 'a.png',
        contentType: 'image/png',
        byteSize: 100,
      }),
    );
    w.bed.storage.put(slot.media.storageKey, pngImage(4, 4));
    valueOf(await w.useCases.completeUpload.execute(slot.media.id));

    await expect(w.useCases.inspectMedia.execute(slot.media.id, w.bed.inStore)).resolves.toBe(
      'failed',
    );
    expect((await stored(w, slot.media.id)).failureReason).toBe('size_mismatch');
  });

  it('fails media whose file never arrived', async () => {
    const w = world();
    const slot = valueOf(
      await w.useCases.createUpload.execute(TEST_STORE, {
        filename: 'a.png',
        contentType: 'image/png',
        byteSize: 10,
      }),
    );
    valueOf(await w.useCases.completeUpload.execute(slot.media.id));

    await w.useCases.inspectMedia.execute(slot.media.id, w.bed.inStore);

    expect((await stored(w, slot.media.id)).failureReason).toBe('missing');
  });

  it('leaves media alone that is not processing, so a retried job changes nothing', async () => {
    const w = world();
    const id = await upload(w, pngImage(4, 4));
    const before = await stored(w, id);

    await expect(w.useCases.inspectMedia.execute(id, w.bed.inStore)).resolves.toBe('skipped');
    expect(await stored(w, id)).toEqual(before);
    expect(w.bed.repository.usage.mediaCount).toBe(1);
  });
});

describe('SVG uploads (threat T11)', () => {
  it('are sanitized and written back, keeping what is safe', async () => {
    const w = world();
    const bytes = Buffer.from(SAFE_SVG);
    const media = await stored(w, await upload(w, bytes, 'image/svg+xml', 'lamp.svg'));

    const written = w.bed.storage.objects.get(media.storageKey);
    const text = Buffer.from(written?.bytes ?? []).toString('utf8');
    expect(media).toMatchObject({
      status: 'ready',
      mimeType: 'image/svg+xml',
      width: 40,
      height: 30,
      byteSize: written?.bytes.length,
    });
    expect(written?.contentType).toBe('image/svg+xml');
    expect(text).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(text).toContain('viewBox="0 0 40 30"');
    expect(text).toContain('<linearGradient id="g">');
    expect(text).toContain('fill="url(#g)"');
    expect(text).toContain('Lamp &amp; co');
    // Vector images scale: every width up to 1280 pixels.
    expect(media.image?.sizes.map((size) => size.width)).toEqual([320, 640, 960, 1280]);
  });

  it.each(Object.entries(SCRIPTED_SVGS))(
    'lose every script and outside reference: %s',
    async (_name, svg) => {
      const w = world();
      const media = await stored(w, await upload(w, Buffer.from(svg), 'image/svg+xml', 'x.svg'));

      if (media.status === 'ready') {
        const text = Buffer.from(w.bed.storage.objects.get(media.storageKey)?.bytes ?? []).toString(
          'utf8',
        );
        for (const marker of SCRIPT_MARKERS)
          expect(text.toLowerCase()).not.toContain(marker.toLowerCase());
      } else {
        // An SVG with nothing safe left, or no size, is refused instead.
        expect(media.status).toBe('failed');
        expect(w.bed.storage.objects.has(media.storageKey)).toBe(false);
      }
    },
  );

  it('are refused when they declare entities', async () => {
    const w = world();
    const media = await stored(w, await upload(w, Buffer.from(ENTITY_SVG), 'image/svg+xml'));
    expect(media).toMatchObject({ status: 'failed', failureReason: 'unsafe_svg' });
  });

  it('are refused when they are an HTML page that contains an SVG', async () => {
    const w = world();
    const page = SPOOFED_FILES['HTML page with an SVG'] ?? Buffer.alloc(0);
    const media = await stored(w, await upload(w, page, 'image/svg+xml'));
    expect(media).toMatchObject({ status: 'failed', failureReason: 'unsupported_type' });
  });

  it('are refused when they are not UTF-8', async () => {
    const w = world();
    const bytes = Buffer.concat([
      Buffer.from('<svg width="1" height="1">'),
      Buffer.from([0xff, 0xfe]),
      Buffer.from('</svg>'),
    ]);
    const media = await stored(w, await upload(w, bytes, 'image/svg+xml'));
    expect(media).toMatchObject({ status: 'failed', failureReason: 'unreadable' });
  });
});

describe('the library (MED-003)', () => {
  it('lists newest first by default, pages, searches name and alternative text, and filters', async () => {
    const w = world();
    const ids: Uuid[] = [];
    for (const name of ['desk.png', 'floor.png', 'Table.png']) {
      ids.push(await upload(w, pngImage(4, 4), 'image/png', name));
      w.bed.clock.advance(1_000);
    }
    const [desk, floor, table] = ids as [Uuid, Uuid, Uuid];
    const updated = valueOf(
      await w.useCases.updateMedia.execute(floor, 3, { alt: 'A brass floor LAMP' }),
    );
    expect(updated.kind).toBe('updated');
    const list = (query: Partial<Parameters<MediaUseCases['listMedia']['execute']>[0]>) =>
      w.useCases.listMedia.execute({
        limit: 10,
        sort: { field: 'createdAt', direction: 'desc' },
        after: null,
        search: null,
        status: null,
        ...query,
      });

    expect((await list({})).map((media) => media.id)).toEqual([table, floor, desk]);
    expect((await list({ search: 'lamp' })).map((media) => media.id)).toEqual([floor]);
    expect((await list({ search: 'TABLE' })).map((media) => media.id)).toEqual([table]);
    expect(await list({ status: 'pending' })).toEqual([]);
    const first = await list({ limit: 1, sort: { field: 'filename', direction: 'asc' } });
    // The database's collation orders names as people read them, case aside.
    expect(first.map((media) => media.filename)).toEqual(['desk.png']);
  });

  it('describes media with alternative text and a focal point, which moves the thumbnail crop', async () => {
    const w = world();
    const id = await upload(w, pngImage(4, 4));
    const { version } = await stored(w, id);

    const outcome = valueOf(
      await w.useCases.updateMedia.execute(id, version, {
        alt: 'Desk lamp',
        focalPoint: { x: 0.25, y: 0.75 },
      }),
    );

    expect(outcome.kind).toBe('updated');
    const media = await stored(w, id);
    expect(media).toMatchObject({ alt: 'Desk lamp', focalPoint: { x: 0.25, y: 0.75 } });
    expect(media.image?.thumbnailUrl).toBe(
      `https://img.test/crop/320x320/0.25,0.75/${media.storageKey}`,
    );
  });

  it('clears a description with null or an empty text', async () => {
    const w = world();
    const id = await upload(w, pngImage(4, 4));
    let { version } = await stored(w, id);
    valueOf(
      await w.useCases.updateMedia.execute(id, version, { alt: 'x', focalPoint: { x: 0, y: 1 } }),
    );
    ({ version } = await stored(w, id));

    valueOf(await w.useCases.updateMedia.execute(id, version, { alt: '', focalPoint: null }));

    expect(await stored(w, id)).toMatchObject({ alt: null, focalPoint: null });
  });

  it('answers a stale version with the media as it is now', async () => {
    const w = world();
    const id = await upload(w, pngImage(4, 4));

    const outcome = valueOf(await w.useCases.updateMedia.execute(id, 1, { alt: 'late' }));

    expect(outcome).toEqual({ kind: 'conflict', current: await stored(w, id) });
    expect((await stored(w, id)).alt).toBeNull();
  });
});

describe('deleting media', () => {
  it('hides it at once and releases its storage', async () => {
    const w = world();
    const id = await upload(w, pngImage(4, 4));
    const { version } = await stored(w, id);

    expect(valueOf(await w.useCases.deleteMedia.execute(id, version, false))).toEqual({
      kind: 'deleted',
    });

    expect(await w.useCases.getMedia.execute(id)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(w.bed.repository.usage).toEqual({ byteSize: 0, mediaCount: 0 });
  });

  it('asks for confirmation when the media is in use (MED-003)', async () => {
    const w = world();
    const id = await upload(w, pngImage(4, 4));
    const { version } = await stored(w, id);
    w.bed.uses.set(id, 2);

    expect(await w.useCases.deleteMedia.execute(id, version, false)).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'in_use', uses: 2 } },
    });
    expect((await stored(w, id)).id).toBe(id);
    expect(w.bed.released).toEqual([]);
    expect(valueOf(await w.useCases.deleteMedia.execute(id, version, true))).toEqual({
      kind: 'deleted',
    });
    // Whatever showed it lets go of it, so the cleanup can remove the row.
    expect(w.bed.released).toEqual([id]);
  });

  it('answers a stale version with the media as it is now', async () => {
    const w = world();
    const id = await upload(w, pngImage(4, 4));
    const outcome = valueOf(await w.useCases.deleteMedia.execute(id, 1, true));
    expect(outcome).toEqual({ kind: 'conflict', current: await stored(w, id) });
  });
});

describe('media for other modules (MED-003)', () => {
  it('offers ready images to show, with their URLs, and views of what still exists', async () => {
    const w = world();
    const ready = await upload(w, pngImage(4, 4));
    const pending = valueOf(
      await w.useCases.createUpload.execute(TEST_STORE, {
        filename: 'later.png',
        contentType: 'image/png',
        byteSize: 10,
      }),
    ).media.id;
    const missing = '0193a9c4-0000-7000-8000-000000000001' as Uuid;

    const usable = await w.useCases.access.usableImages([ready, ready, pending, missing]);
    expect([...usable.keys()]).toEqual([ready]);
    expect(usable.get(ready)?.image?.thumbnailUrl).toBeTypeOf('string');

    const views = await w.useCases.access.views([ready, pending, missing]);
    expect([...views.keys()].sort()).toEqual([ready, pending].sort());
    expect(views.get(pending)?.image).toBeNull();
    expect((await w.useCases.access.views([])).size).toBe(0);
  });

  it('counts uses across every registered module, and has each release them', async () => {
    const registry = new MediaReferenceRegistry();
    const released: string[] = [];
    const counter = (name: string, uses: number) => ({
      usesOf: () => Promise.resolve(uses),
      release: (id: Uuid) => {
        released.push(`${name}:${id}`);
        return Promise.resolve();
      },
    });
    const id = '0193a9c4-0000-7000-8000-000000000002' as Uuid;
    expect(await registry.usesOf(id)).toBe(0);

    registry.register(counter('products', 2));
    registry.register(counter('collections', 1));
    expect(await registry.usesOf(id)).toBe(3);
    await registry.release(id);
    expect(released).toEqual([`products:${id}`, `collections:${id}`]);
  });
});

describe('the nightly cleanup (P2.1.5)', () => {
  it('purges deleted media and day-old abandoned or failed uploads, files first', async () => {
    const w = world();
    const kept = await upload(w, pngImage(4, 4));
    const deleted = await upload(w, pngImage(4, 4));
    valueOf(
      await w.useCases.deleteMedia.execute(deleted, (await stored(w, deleted)).version, true),
    );
    const failed = await upload(w, SPOOFED_FILES['PDF document'] ?? Buffer.alloc(0));
    const abandoned = valueOf(
      await w.useCases.createUpload.execute(TEST_STORE, {
        filename: 'later.png',
        contentType: 'image/png',
        byteSize: 10,
      }),
    ).media;
    const deletedKey = w.bed.repository.rows.get(deleted)?.storageKey;

    expect(await w.useCases.cleanUpMedia.execute(w.bed.inStore)).toEqual({
      purged: 1,
      reinspected: 0,
    });
    expect(w.bed.storage.removed).toContain(deletedKey);
    expect(w.bed.repository.rows.has(deleted)).toBe(false);

    w.bed.clock.advance(24 * 3_600_000);
    expect(await w.useCases.cleanUpMedia.execute(w.bed.inStore)).toEqual({
      purged: 2,
      reinspected: 0,
    });
    expect([...w.bed.repository.rows.keys()]).toEqual([kept]);
    expect(w.bed.repository.rows.has(failed)).toBe(false);
    expect(w.bed.repository.rows.has(abandoned.id)).toBe(false);
  });

  it('asks again for an inspection that has waited an hour', async () => {
    const w = world();
    const slot = valueOf(
      await w.useCases.createUpload.execute(TEST_STORE, {
        filename: 'a.png',
        contentType: 'image/png',
        byteSize: 10,
      }),
    );
    valueOf(await w.useCases.completeUpload.execute(slot.media.id));
    w.bed.clock.advance(3_600_000);

    expect(await w.useCases.cleanUpMedia.execute(w.bed.inStore)).toEqual({
      purged: 0,
      reinspected: 1,
    });
    expect(w.bed.inspections).toEqual([slot.media.id, slot.media.id]);
  });
});
