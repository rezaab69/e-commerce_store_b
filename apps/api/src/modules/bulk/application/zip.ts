// A ZIP archive written as it is made (P7.6.2), so that a store's files never sit in memory or on a
// disk: each entry's sizes follow its bytes, and the list of all entries comes last. Archives and
// files past 4 GiB, and more than 65,534 entries, use the ZIP64 records every current reader knows
// (PKWARE APPNOTE 6.3.10, §4.3).
import { Buffer } from 'node:buffer';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflateRaw } from 'node:zlib';

export interface ZipSink {
  write(bytes: Uint8Array): Promise<void>;
}

export interface ZipEntryOptions {
  /** The path in the archive, with `/` between folders. */
  readonly name: string;
  readonly modifiedAt: Date;
  /** `false` for what is compressed already, such as images. */
  readonly compress: boolean;
}

interface WrittenEntry {
  readonly name: Buffer;
  readonly method: number;
  readonly time: number;
  readonly date: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
}

const STORED = 0;
const DEFLATED = 8;
/** The sizes come after the data; the name is UTF-8. */
const FLAGS = 0x0808;
const VERSION = 20;
const VERSION_ZIP64 = 45;
const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;

/** The date and time of MS-DOS, in UTC: two seconds at a time, from 1980. */
function dosTime(at: Date): { readonly date: number; readonly time: number } {
  const year = Math.max(at.getUTCFullYear() - 1980, 0);
  return {
    date: (year << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
  };
}

/** Numbers of two, four or eight bytes, the smallest first. */
function record(...fields: readonly (readonly [bytes: 2 | 4 | 8, value: number])[]): Buffer {
  const buffer = Buffer.alloc(fields.reduce((length, [bytes]) => length + bytes, 0));
  let at = 0;
  for (const [bytes, value] of fields) {
    if (bytes === 8) buffer.writeBigUInt64LE(BigInt(value), at);
    else buffer.writeUIntLE(value, at, bytes);
    at += bytes;
  }
  return buffer;
}

export class ZipWriter {
  readonly #sink: ZipSink;
  /** What does not fit below this needs the ZIP64 records; a test sets it low. */
  readonly #limit: number;
  readonly #entries: WrittenEntry[] = [];
  #offset = 0;

  constructor(sink: ZipSink, limit = MAX_32) {
    this.#sink = sink;
    this.#limit = limit;
  }

  async #emit(bytes: Uint8Array): Promise<void> {
    if (bytes.length === 0) return;
    await this.#sink.write(bytes);
    this.#offset += bytes.length;
  }

  async add(options: ZipEntryOptions, body: AsyncIterable<Uint8Array>): Promise<void> {
    const { compress, modifiedAt } = options;
    const name = Buffer.from(options.name, 'utf8');
    const method = compress ? DEFLATED : STORED;
    const { date, time } = dosTime(modifiedAt);
    const offset = this.#offset;
    await this.#emit(
      record(
        [4, 0x04034b50],
        [2, VERSION],
        [2, FLAGS],
        [2, method],
        [2, time],
        [2, date],
        [4, 0],
        [4, 0],
        [4, 0],
        [2, name.length],
        [2, 0],
      ),
    );
    await this.#emit(name);

    let crc = 0;
    let size = 0;
    async function* counted(): AsyncGenerator<Uint8Array> {
      for await (const chunk of body) {
        crc = crc32(chunk, crc);
        size += chunk.length;
        yield chunk;
      }
    }
    const start = this.#offset;
    const write = async (chunks: AsyncIterable<Uint8Array>): Promise<void> => {
      for await (const chunk of chunks) await this.#emit(chunk);
    };
    if (compress) await pipeline(counted, createDeflateRaw(), write);
    else await write(counted());
    const compressedSize = this.#offset - start;

    const width = size >= this.#limit || compressedSize >= this.#limit ? 8 : 4;
    await this.#emit(record([4, 0x08074b50], [4, crc], [width, compressedSize], [width, size]));
    this.#entries.push({ name, method, time, date, crc, compressedSize, size, offset });
  }

  /** The list of the entries: an archive without it cannot be opened. */
  async finish(): Promise<void> {
    const start = this.#offset;
    for (const entry of this.#entries) await this.#emit(this.#listed(entry));
    const length = this.#offset - start;
    const count = this.#entries.length;
    const isLarge = count >= MAX_16 || start >= this.#limit || length >= this.#limit;
    if (isLarge) {
      const at = this.#offset;
      await this.#emit(
        record(
          [4, 0x06064b50],
          [8, 44],
          [2, VERSION_ZIP64],
          [2, VERSION_ZIP64],
          [4, 0],
          [4, 0],
          [8, count],
          [8, count],
          [8, length],
          [8, start],
        ),
      );
      await this.#emit(record([4, 0x07064b50], [4, 0], [8, at], [4, 1]));
    }
    await this.#emit(
      record(
        [4, 0x06054b50],
        [2, 0],
        [2, 0],
        [2, isLarge ? MAX_16 : count],
        [2, isLarge ? MAX_16 : count],
        [4, isLarge ? MAX_32 : length],
        [4, isLarge ? MAX_32 : start],
        [2, 0],
      ),
    );
  }

  #listed(entry: WrittenEntry): Buffer {
    const { compressedSize, crc, date, method, name, offset, size, time } = entry;
    const isLarge = [compressedSize, size, offset].some((value) => value >= this.#limit);
    // All three together, so that a reader finds each where it expects it.
    const extra = isLarge
      ? record([2, 1], [2, 24], [8, size], [8, compressedSize], [8, offset])
      : Buffer.alloc(0);
    const version = isLarge ? VERSION_ZIP64 : VERSION;
    return Buffer.concat([
      record(
        [4, 0x02014b50],
        [2, version],
        [2, version],
        [2, FLAGS],
        [2, method],
        [2, time],
        [2, date],
        [4, crc],
        [4, isLarge ? MAX_32 : compressedSize],
        [4, isLarge ? MAX_32 : size],
        [2, name.length],
        [2, extra.length],
        [2, 0],
        [2, 0],
        [2, 0],
        [4, 0],
        [4, isLarge ? MAX_32 : offset],
      ),
      name,
      extra,
    ]);
  }
}
