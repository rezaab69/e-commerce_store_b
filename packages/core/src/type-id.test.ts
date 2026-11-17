import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ID_PREFIXES } from './id-prefixes.ts';
import { err, ok, unwrap } from './result.ts';
import { decodeTypeId, encodeTypeId, isIdPrefix, parseTypeId } from './type-id.ts';
import { parseUuid, type Uuid } from './uuid.ts';

const uuid = (value: string): Uuid => unwrap(parseUuid(value));

/** Independent reference: the suffix is the UUID as a 26-digit base32 number (TypeID spec). */
function referenceSuffix(value: Uuid): string {
  let number = BigInt(`0x${value.replaceAll('-', '')}`);
  let suffix = '';
  for (let digit = 0; digit < 26; digit += 1) {
    suffix = '0123456789abcdefghjkmnpqrstvwxyz'.charAt(Number(number % 32n)) + suffix;
    number /= 32n;
  }
  return suffix;
}

// The valid cases of the TypeID specification (spec/valid.yml), under a registered prefix.
const SPEC_VECTORS = [
  ['00000000-0000-0000-0000-000000000000', '00000000000000000000000000'],
  ['00000000-0000-0000-0000-000000000001', '00000000000000000000000001'],
  ['00000000-0000-0000-0000-00000000000a', '0000000000000000000000000a'],
  ['00000000-0000-0000-0000-000000000010', '0000000000000000000000000g'],
  ['00000000-0000-0000-0000-000000000020', '00000000000000000000000010'],
  ['ffffffff-ffff-ffff-ffff-ffffffffffff', '7zzzzzzzzzzzzzzzzzzzzzzzzz'],
  ['0110c853-1d09-52d8-d73e-1194e95b5f19', '0123456789abcdefghjkmnpqrs'],
  ['01890a5d-ac96-774b-bcce-b302099a8057', '01h455vb4pex5vsknk084sn02q'],
] as const;

const ZEROS = '00000000000000000000000000';

describe('encodeTypeId', () => {
  it.each(SPEC_VECTORS)('encodes %s as the specification requires', (value, suffix) => {
    expect(encodeTypeId('prod', uuid(value))).toBe(`prod_${suffix}`);
  });

  it('agrees with the reference encoding for any UUID', () => {
    fc.assert(
      fc.property(fc.uuid(), (value) => {
        expect(encodeTypeId('ord', uuid(value))).toBe(`ord_${referenceSuffix(uuid(value))}`);
      }),
    );
  });
});

describe('parseTypeId', () => {
  it.each(SPEC_VECTORS)('decodes the specification vector %s', (value, suffix) => {
    expect(parseTypeId(`prod_${suffix}`)).toEqual(ok({ prefix: 'prod', uuid: value }));
  });

  // The invalid cases of the TypeID specification (spec/invalid.yml) whose suffix is wrong,
  // plus an identifier without a prefix, which this platform never issues.
  it.each([
    ['empty', ''],
    ['separator only', '_'],
    ['empty prefix', `_${ZEROS}`],
    ['no prefix', ZEROS],
    ['empty suffix', 'prod_'],
    ['short suffix', 'prod_1234567890123456789012345'],
    ['long suffix', 'prod_123456789012345678901234567'],
    ['space in suffix', 'prod_1234567890123456789012345 '],
    ['uppercase suffix', 'prod_0123456789ABCDEFGHJKMNPQRS'],
    ['hyphens', 'prod_123456789-123456789-123456'],
    ['wrong alphabet', 'prod_ooooooiiiiiiuuuuuuulllllll'],
    ['ambiguous Crockford letters', 'prod_i23456789ol23456789oi23456'],
    ['non-ASCII suffix', `prod_é${ZEROS.slice(1)}`],
    ['Crockford hyphens', 'prod_123456789-0123456789-0123456'],
    ['more than 128 bits', 'prod_8zzzzzzzzzzzzzzzzzzzzzzzzz'],
  ])('rejects a malformed identifier (%s)', (_case, value) => {
    expect(parseTypeId(value)).toEqual(err('invalid_type_id'));
  });

  // The specification's invalid prefixes, and valid prefixes this platform does not issue.
  it.each([
    ['uppercase', `PREFIX_${ZEROS}`],
    ['uppercase registered prefix', `PROD_${ZEROS}`],
    ['numeric', `12345_${ZEROS}`],
    ['period', `pre.fix_${ZEROS}`],
    ['non-ASCII', `préfix_${ZEROS}`],
    ['leading spaces', `  prod_${ZEROS}`],
    ['64 characters', `${'abcdefghijklmnopqrstuvwxyz'.repeat(2)}abcdefghijkl_${ZEROS}`],
    ['leading underscore', `_prod_${ZEROS}`],
    ['trailing underscore', `prod__${ZEROS}`],
    ['valid but unregistered', `prefix_${ZEROS}`],
  ])('rejects a prefix that is not registered (%s)', (_case, value) => {
    expect(parseTypeId(value)).toEqual(err('unknown_id_prefix'));
  });
});

describe('decodeTypeId', () => {
  it('round-trips any UUID under any registered prefix', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.constantFrom(...Object.values(ID_PREFIXES)), (value, prefix) => {
        expect(decodeTypeId(prefix, encodeTypeId(prefix, uuid(value)))).toEqual(ok(value));
      }),
    );
  });

  it('refuses an identifier of another entity', () => {
    const productId = encodeTypeId('prod', uuid(SPEC_VECTORS[7][0]));
    expect(decodeTypeId('ord', productId)).toEqual(err('id_prefix_mismatch'));
  });

  it('passes on a malformed identifier', () => {
    expect(decodeTypeId('prod', 'prod_!')).toEqual(err('invalid_type_id'));
  });
});

describe('isIdPrefix', () => {
  it('recognizes exactly the registered prefixes', () => {
    expect(isIdPrefix('prod')).toBe(true);
    expect(isIdPrefix('store')).toBe(true);
    expect(isIdPrefix('PROD')).toBe(false);
    expect(isIdPrefix('prefix')).toBe(false);
    expect(isIdPrefix('')).toBe(false);
  });
});
