import { deflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { firstPixelOf } from './png-pixel.ts';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A chunk; its checksum is left zero, which the reader does not check. */
function chunk(type: string, body: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]);
}

function header(depth: number, colorType: number, interlace = 0): Buffer {
  const body = Buffer.alloc(13);
  body.writeUInt32BE(1, 0);
  body.writeUInt32BE(1, 4);
  body.writeUInt8(depth, 8);
  body.writeUInt8(colorType, 9);
  body.writeUInt8(interlace, 12);
  return chunk('IHDR', body);
}

/** A 1 × 1 PNG whose only row is `filter` followed by `pixel`. */
function png(
  depth: number,
  colorType: number,
  pixel: number[],
  { filter = 0, extra = [] as Buffer[], interlace = 0 } = {},
): Uint8Array {
  return Buffer.concat([
    SIGNATURE,
    header(depth, colorType, interlace),
    ...extra,
    chunk('IDAT', deflateSync(Buffer.from([filter, ...pixel]))),
    chunk('IEND', new Uint8Array()),
  ]);
}

describe('firstPixelOf', () => {
  it('reads RGB and RGBA of 8 bits a channel', () => {
    expect(firstPixelOf(png(8, 2, [0xc0, 0x80, 0x40]))).toEqual({
      red: 0xc0,
      green: 0x80,
      blue: 0x40,
      alpha: 255,
    });
    expect(firstPixelOf(png(8, 6, [1, 2, 3, 4]))).toEqual({ red: 1, green: 2, blue: 3, alpha: 4 });
  });

  it('reads the first pixel whatever filter its row has', () => {
    for (const filter of [0, 1, 2, 3, 4]) {
      expect(firstPixelOf(png(8, 2, [10, 20, 30], { filter }))).toMatchObject({
        red: 10,
        green: 20,
        blue: 30,
      });
    }
  });

  it('keeps the high byte of 16-bit samples', () => {
    expect(firstPixelOf(png(16, 6, [0xab, 0xff, 0x12, 0x00, 0x34, 0x99, 0xff, 0xff]))).toEqual({
      red: 0xab,
      green: 0x12,
      blue: 0x34,
      alpha: 0xff,
    });
  });

  it('reads grey, with and without alpha, and greys of fewer bits', () => {
    expect(firstPixelOf(png(8, 0, [0x7f]))).toEqual({
      red: 127,
      green: 127,
      blue: 127,
      alpha: 255,
    });
    expect(firstPixelOf(png(8, 4, [0x10, 0x20]))).toEqual({
      red: 16,
      green: 16,
      blue: 16,
      alpha: 32,
    });
    expect(firstPixelOf(png(1, 0, [0b1000_0000]))).toMatchObject({ red: 255 });
    expect(firstPixelOf(png(2, 0, [0b0100_0000]))).toMatchObject({ red: 85 });
  });

  it('looks a palette index up, with its transparency', () => {
    const palette = chunk('PLTE', Buffer.from([0, 0, 0, 0x22, 0x44, 0x66]));
    const transparency = chunk('tRNS', Buffer.from([255, 0x80]));
    expect(firstPixelOf(png(8, 3, [1], { extra: [palette, transparency] }))).toEqual({
      red: 0x22,
      green: 0x44,
      blue: 0x66,
      alpha: 0x80,
    });
    expect(firstPixelOf(png(8, 3, [1], { extra: [palette] }))).toMatchObject({ alpha: 255 });
    expect(firstPixelOf(png(8, 3, [7], { extra: [palette] }))).toBeNull();
  });

  it('refuses what it cannot read', () => {
    const valid = png(8, 2, [1, 2, 3]);
    expect(firstPixelOf(new Uint8Array())).toBeNull();
    expect(firstPixelOf(Buffer.from('GIF89a'))).toBeNull();
    expect(firstPixelOf(valid.subarray(0, valid.length - 20))).toBeNull();
    expect(firstPixelOf(png(8, 5, [1]))).toBeNull();
    expect(firstPixelOf(png(8, 2, [1, 2, 3], { interlace: 1 }))).toBeNull();
    expect(firstPixelOf(png(8, 2, [1]))).toBeNull();
    const notDeflated = Buffer.concat([
      SIGNATURE,
      header(8, 2),
      chunk('IDAT', Buffer.from('not deflate')),
      chunk('IEND', new Uint8Array()),
    ]);
    expect(firstPixelOf(notDeflated)).toBeNull();
  });

  it('refuses image data that inflates past a single small row', () => {
    const bomb = Buffer.concat([
      SIGNATURE,
      header(8, 2),
      chunk('IDAT', deflateSync(Buffer.alloc(10 * 1024 * 1024))),
      chunk('IEND', new Uint8Array()),
    ]);
    expect(firstPixelOf(bomb)).toBeNull();
  });
});
