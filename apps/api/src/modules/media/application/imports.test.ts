import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  pngImage,
  SAFE_SVG,
  SCRIPT_MARKERS,
  SCRIPTED_SVGS,
  SPOOFED_FILES,
} from '../test-support/corpus.ts';
import { mediaTestbed, TEST_STORE } from '../test-support/testbed.ts';
import { createMediaUseCases } from './use-cases.ts';

function world() {
  const bed = mediaTestbed();
  return { bed, imports: createMediaUseCases(bed.deps).imports };
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

describe('images imported from bytes (P2.7.3)', () => {
  it('stores a ready image with its real type, size and checksum, counted in usage', async () => {
    const { bed, imports } = world();
    const png = pngImage(40, 30);

    const result = await imports.importImage(
      TEST_STORE,
      { bytes: png, filename: 'lamp.png' },
      bed.inStore,
    );

    expect(result).toMatchObject({ ok: true, value: { reused: false } });
    if (!result.ok) return;
    const id = result.value.id;
    expect(bed.repository.rows.get(id)).toMatchObject({
      status: 'ready',
      mimeType: 'image/png',
      width: 40,
      height: 30,
      byteSize: png.length,
      checksum: sha256(png),
      filename: 'lamp.png',
      storageKey: `stores/${TEST_STORE}/media/${id}/original`,
    });
    expect(bed.storage.objects.get(`stores/${TEST_STORE}/media/${id}/original`)?.bytes).toEqual(
      png,
    );
    expect(bed.repository.usage).toEqual({ byteSize: png.length, mediaCount: 1 });
    // Judged here: no inspection job is asked for.
    expect(bed.inspections).toEqual([]);
  });

  it('gives a new image its alternative text, and leaves that of one it has', async () => {
    const { bed, imports } = world();
    const image = { bytes: pngImage(12, 12), filename: 'a.png' };
    const first = await imports.importImage(TEST_STORE, { ...image, alt: ' A lamp ' }, bed.inStore);
    await imports.importImage(TEST_STORE, { ...image, alt: 'Another' }, bed.inStore);
    expect(first.ok && bed.repository.rows.get(first.value.id)?.alt).toBe('A lamp');
  });

  it('reuses a ready image with the same content instead of storing it again', async () => {
    const { bed, imports } = world();
    const png = pngImage(10, 10);
    const first = await imports.importImage(
      TEST_STORE,
      { bytes: png, filename: 'a.png' },
      bed.inStore,
    );
    const second = await imports.importImage(
      TEST_STORE,
      { bytes: png, filename: 'b.png' },
      bed.inStore,
    );

    expect(first.ok && second.ok && second.value).toEqual(
      first.ok && { id: first.value.id, reused: true },
    );
    expect(bed.repository.rows.size).toBe(1);
    expect(bed.storage.objects.size).toBe(1);
  });

  it('does not reuse deleted media', async () => {
    const { bed, imports } = world();
    const png = pngImage(10, 10);
    const first = await imports.importImage(
      TEST_STORE,
      { bytes: png, filename: 'a.png' },
      bed.inStore,
    );
    if (!first.ok) throw new Error('expected an image');
    const version = bed.repository.rows.get(first.value.id)?.version ?? 0;
    expect(await bed.repository.softDelete(first.value.id, version, bed.clock.now())).toBe(true);

    const again = await imports.importImage(
      TEST_STORE,
      { bytes: png, filename: 'a.png' },
      bed.inStore,
    );
    expect(again.ok && again.value.reused).toBe(false);
    expect(again.ok && again.value.id).not.toBe(first.value.id);
  });

  it.each(Object.entries(SPOOFED_FILES))(
    'refuses what is not an image: %s',
    async (_name, bytes) => {
      const { bed, imports } = world();
      const result = await imports.importImage(
        TEST_STORE,
        { bytes, filename: 'x.png' },
        bed.inStore,
      );

      expect(result.ok).toBe(false);
      expect(['unsupported_type', 'unreadable']).toContain(!result.ok && result.error);
      expect(bed.repository.rows.size).toBe(0);
      expect(bed.storage.objects.size).toBe(0);
    },
  );

  it('refuses an image the plan has no more room for (MED-004)', async () => {
    const { bed, imports } = world();
    bed.plan.bytes = 1;
    const result = await imports.importImage(
      TEST_STORE,
      { bytes: pngImage(2, 2), filename: 'a.png' },
      bed.inStore,
    );

    expect(result).toEqual({ ok: false, error: 'storage_full' });
    expect(bed.repository.rows.size).toBe(0);
  });

  it('refuses a decompression bomb by its declared dimensions', async () => {
    const { bed, imports } = world();
    const bomb = pngImage(2, 2, { width: 100_000, height: 100_000 });
    const result = await imports.importImage(
      TEST_STORE,
      { bytes: bomb, filename: 'x.png' },
      bed.inStore,
    );
    expect(result).toEqual({ ok: false, error: 'dimensions_too_large' });
  });

  it('stores an SVG sanitized, and refuses one that is unsafe', async () => {
    const { bed, imports } = world();
    const safe = await imports.importImage(
      TEST_STORE,
      { bytes: new TextEncoder().encode(SAFE_SVG), filename: 'logo.svg' },
      bed.inStore,
    );
    if (!safe.ok) throw new Error('expected an image');
    expect(bed.repository.rows.get(safe.value.id)?.mimeType).toBe('image/svg+xml');

    for (const svg of Object.values(SCRIPTED_SVGS)) {
      const result = await imports.importImage(
        TEST_STORE,
        { bytes: new TextEncoder().encode(svg), filename: 'x.svg' },
        bed.inStore,
      );
      if (!result.ok) continue;
      const stored = new TextDecoder().decode(
        bed.storage.objects.get(`stores/${TEST_STORE}/media/${result.value.id}/original`)?.bytes,
      );
      for (const marker of SCRIPT_MARKERS) expect(stored.toLowerCase()).not.toContain(marker);
    }
  });

  it('checks without storing anything', () => {
    const { bed, imports } = world();
    expect(imports.checkImage(pngImage(5, 5))).toEqual({ ok: true, value: undefined });
    expect(imports.checkImage(new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false });
    expect(bed.repository.rows.size).toBe(0);
  });

  it('finds a ready image by its content', async () => {
    const { bed, imports } = world();
    const png = pngImage(6, 6);
    expect(await bed.inStore(() => imports.findByContent(png))).toBeNull();
    const result = await imports.importImage(
      TEST_STORE,
      { bytes: png, filename: 'a.png' },
      bed.inStore,
    );
    if (!result.ok) throw new Error('expected an image');
    expect(await bed.inStore(() => imports.findByContent(png))).toBe(result.value.id);
  });
});
