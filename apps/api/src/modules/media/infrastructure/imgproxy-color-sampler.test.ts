import { deflateSync } from 'node:zlib';

import { describe, expect, it, vi } from 'vitest';

import { ImgproxyColorSampler } from './imgproxy-color-sampler.ts';

function chunk(type: string, body: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]);
}

/** A 1 × 1 RGBA PNG. */
function pixel(red: number, green: number, blue: number, alpha = 255): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, red, green, blue, alpha]))),
    chunk('IEND', new Uint8Array()),
  ]);
}

function samplerAnswering(response: Response | Error) {
  const fetchFn = vi.fn<typeof fetch>(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
  );
  const failures: unknown[] = [];
  const sampler = new ImgproxyColorSampler(
    { sampleUrl: (key) => `https://img.example/sample/${key}` },
    { fetch: fetchFn, onFailure: (error) => failures.push(error) },
  );
  return { sampler, fetchFn, failures };
}

describe('the color of an image, from imgproxy (P3.8.4)', () => {
  it('is the one pixel imgproxy squeezes the image into', async () => {
    const { sampler, fetchFn, failures } = samplerAnswering(new Response(pixel(0xb0, 0x8d, 0x07)));
    await expect(sampler.averageColor('stores/s/media/m/original')).resolves.toBe('#b08d07');
    expect(fetchFn).toHaveBeenCalledWith(
      'https://img.example/sample/stores/s/media/m/original',
      expect.objectContaining({ signal: expect.any(AbortSignal) as unknown }),
    );
    expect(failures).toEqual([]);
  });

  it('is not told for an image transparent anywhere', async () => {
    const { sampler, failures } = samplerAnswering(new Response(pixel(1, 2, 3, 254)));
    await expect(sampler.averageColor('key')).resolves.toBeNull();
    expect(failures).toEqual([]);
  });

  it.each([
    ['an error', new Response('no', { status: 500 })],
    ['something else than a PNG', new Response('<html>')],
    ['a sample too large', new Response(new Uint8Array(70 * 1024))],
    ['no answer', new Error('connection refused')],
  ])('is unknown, and reported, when imgproxy answers %s', async (_what, response) => {
    const { sampler, failures } = samplerAnswering(response);
    await expect(sampler.averageColor('key')).resolves.toBeNull();
    expect(failures).toHaveLength(1);
  });
});
