import type { Brand } from './brand.ts';
import { invariant } from './errors.ts';
import { err, ok, type Result } from './result.ts';

/** A UUID in canonical form: lowercase hexadecimal digits in the 8-4-4-4-12 layout. */
export type Uuid = Brand<string, 'Uuid'>;

const CANONICAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUuid(value: unknown): value is Uuid {
  return typeof value === 'string' && CANONICAL.test(value);
}

/** Parses a UUID in the 8-4-4-4-12 layout; uppercase digits are accepted and made lowercase. */
export function parseUuid(value: string): Result<Uuid, 'invalid_uuid'> {
  const normalized = value.toLowerCase();
  return isUuid(normalized) ? ok(normalized) : err('invalid_uuid');
}

/** The 16 bytes of a UUID, most significant first. */
export function uuidToBytes(uuid: Uuid): Uint8Array<ArrayBuffer> {
  const hex = uuid.replaceAll('-', '');
  const bytes = new Uint8Array(16);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/** Formats 16 bytes, most significant first, as a canonical UUID. */
export function uuidFromBytes(bytes: Uint8Array): Uuid {
  invariant(bytes.length === 16, `A UUID has 16 bytes, not ${bytes.length}`);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  // Sixteen bytes always give 32 lowercase hexadecimal digits, so the layout below is canonical.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Uuid;
}
