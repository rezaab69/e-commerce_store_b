import type { Brand } from './brand.ts';
import { ID_PREFIXES, type IdPrefix } from './id-prefixes.ts';
import { err, ok, type Result } from './result.ts';
import { type Uuid, uuidFromBytes, uuidToBytes } from './uuid.ts';

/**
 * A public identifier: a registered prefix, an underscore, and the UUID as 26 base32 digits
 * (data model §1.2, ADR-011), for example `prod_01h455vb4pex5vsknk084sn02q`. The format follows
 * the TypeID specification.
 */
export type TypeId<P extends IdPrefix = IdPrefix> = Brand<`${P}_${string}`, 'TypeId'>;

export type TypeIdError = 'invalid_type_id' | 'unknown_id_prefix' | 'id_prefix_mismatch';

export interface ParsedTypeId {
  readonly prefix: IdPrefix;
  readonly uuid: Uuid;
}

// Crockford's base32 alphabet in lowercase, without its decoding aliases, as TypeID requires.
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const SUFFIX_LENGTH = 26;
const PREFIXES: ReadonlySet<string> = new Set(Object.values(ID_PREFIXES));
const DIGIT_VALUES = digitValues();

export function isIdPrefix(value: string): value is IdPrefix {
  return PREFIXES.has(value);
}

export function encodeTypeId<P extends IdPrefix>(prefix: P, uuid: Uuid): TypeId<P> {
  // A registered prefix and a 26-digit suffix make a valid TypeId.
  return `${prefix}_${encodeSuffix(uuidToBytes(uuid))}` as TypeId<P>;
}

/** Parses an identifier of any registered entity. */
export function parseTypeId(value: string): Result<ParsedTypeId, TypeIdError> {
  const separator = value.lastIndexOf('_');
  if (separator <= 0) {
    return err('invalid_type_id');
  }
  const bytes = decodeSuffix(value.slice(separator + 1));
  if (bytes === undefined) {
    return err('invalid_type_id');
  }
  const prefix = value.slice(0, separator);
  if (!isIdPrefix(prefix)) {
    return err('unknown_id_prefix');
  }
  return ok({ prefix, uuid: uuidFromBytes(bytes) });
}

/** Parses an identifier that must belong to the entity with prefix `expected`. */
export function decodeTypeId(expected: IdPrefix, value: string): Result<Uuid, TypeIdError> {
  const parsed = parseTypeId(value);
  if (!parsed.ok) {
    return parsed;
  }
  return parsed.value.prefix === expected ? ok(parsed.value.uuid) : err('id_prefix_mismatch');
}

/** 128 bits as 26 five-bit digits: the value is padded on the left with two zero bits. */
function encodeSuffix(bytes: Uint8Array): string {
  let suffix = '';
  let buffer = 0;
  let bits = 2;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      suffix += ALPHABET.charAt((buffer >>> bits) & 0b1_1111);
    }
    buffer &= (1 << bits) - 1;
  }
  return suffix;
}

/** The inverse of `encodeSuffix`, or `undefined` for anything that is not a valid suffix. */
function decodeSuffix(suffix: string): Uint8Array<ArrayBuffer> | undefined {
  if (suffix.length !== SUFFIX_LENGTH) {
    return undefined;
  }
  const bytes = new Uint8Array(16);
  let buffer = 0;
  // The first digit carries the two padding bits, which must be zero: its value is at most 7.
  let bits = -2;
  let index = 0;
  for (let position = 0; position < SUFFIX_LENGTH; position += 1) {
    const value = DIGIT_VALUES[suffix.charCodeAt(position)] ?? -1;
    if (value < 0 || (position === 0 && value > 7)) {
      return undefined;
    }
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index] = (buffer >>> bits) & 0xff;
      index += 1;
      buffer &= (1 << bits) - 1;
    }
  }
  return bytes;
}

/** Character code to digit value, -1 for characters outside the alphabet. */
function digitValues(): Int8Array {
  const values = new Int8Array(128).fill(-1);
  for (let digit = 0; digit < ALPHABET.length; digit += 1) {
    values[ALPHABET.charCodeAt(digit)] = digit;
  }
  return values;
}
