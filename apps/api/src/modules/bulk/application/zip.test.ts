import { Buffer } from 'node:buffer';
import { crc32, inflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { ZipWriter } from './zip.ts';

const AT = new Date('2026-12-26T10:20:30.000Z');

async function* body(...chunks: readonly string[]): AsyncGenerator<Uint8Array> {
  for (const chunk of chunks) yield await Promise.resolve(Buffer.from(chunk));
}

async function archive(
  entries: readonly { name: string; text: readonly string[]; compress: boolean }[],
  limit?: number,
): Promise<Buffer> {
  const written: Uint8Array[] = [];
  const zip = new ZipWriter(
    {
      write: (bytes) => {
        written.push(Uint8Array.from(bytes));
        return Promise.resolve();
      },
    },
    limit,
  );
  for (const { compress, name, text } of entries) {
    await zip.add({ name, modifiedAt: AT, compress }, body(...text));
  }
  await zip.finish();
  return Buffer.concat(written);
}

/** Reads an archive the way unpackers do: from its end. */
function read(file: Buffer): { files: Record<string, string>; isZip64: boolean } {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  let count = file.readUInt16LE(end + 10);
  let at = file.readUInt32LE(end + 16);
  const isZip64 = count === 0xffff;
  if (isZip64) {
    expect(file.readUInt32LE(end - 20)).toBe(0x07064b50);
    const record = Number(file.readBigUInt64LE(end - 12));
    expect(file.readUInt32LE(record)).toBe(0x06064b50);
    count = Number(file.readBigUInt64LE(record + 32));
    at = Number(file.readBigUInt64LE(record + 48));
  }
  const files: Record<string, string> = {};
  for (let index = 0; index < count; index += 1) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const method = file.readUInt16LE(at + 10);
    const nameLength = file.readUInt16LE(at + 28);
    const extraLength = file.readUInt16LE(at + 30);
    const name = file.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const extra = at + 46 + nameLength;
    const isLarge = extraLength > 0;
    const size = isLarge ? Number(file.readBigUInt64LE(extra + 4)) : file.readUInt32LE(at + 24);
    const packed = isLarge ? Number(file.readBigUInt64LE(extra + 12)) : file.readUInt32LE(at + 20);
    const local = isLarge ? Number(file.readBigUInt64LE(extra + 20)) : file.readUInt32LE(at + 42);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const data = file.subarray(start, start + packed);
    const plain = method === 8 ? inflateRawSync(data) : data;
    expect(plain).toHaveLength(size);
    expect(crc32(plain)).toBe(file.readUInt32LE(at + 16));
    files[name] = plain.toString('utf8');
    at = extra + extraLength;
  }
  return { files, isZip64 };
}

const ENTRIES = [
  { name: 'README.txt', text: ['read '.repeat(500), 'me'], compress: true },
  { name: 'محصولات/چراغ.json', text: ['{"title":"چراغ"}'], compress: true },
  { name: 'media/lamp.jpg', text: ['not really a picture'], compress: false },
  { name: 'empty.csv', text: [], compress: true },
];
const FILES = Object.fromEntries(ENTRIES.map(({ name, text }) => [name, text.join('')]));

describe('a ZIP archive written as it is made (P7.6.2)', () => {
  it('holds every file, with names of any language', async () => {
    const file = await archive(ENTRIES);
    expect(read(file)).toEqual({ files: FILES, isZip64: false });
    expect(file.length).toBeLessThan(1_000);
  });

  it('reads the same past the size of the first format', async () => {
    expect(read(await archive(ENTRIES, 1))).toEqual({ files: FILES, isZip64: true });
  });

  it('is an archive without any file', async () => {
    expect(read(await archive([]))).toEqual({ files: {}, isZip64: false });
  });

  it('fails when a file cannot be read to its end', async () => {
    async function* broken(): AsyncGenerator<Uint8Array> {
      yield await Promise.resolve(Buffer.from('half'));
      throw new Error('The storage went away');
    }
    const zip = new ZipWriter({ write: () => Promise.resolve() });
    await expect(zip.add({ name: 'a', modifiedAt: AT, compress: true }, broken())).rejects.toThrow(
      'The storage went away',
    );
  });
});
