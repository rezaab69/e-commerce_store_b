import { describe, expect, it } from 'vitest';

import * as core from './index.ts';

describe('the public interface of @sb/core', () => {
  // A deliberate change to the public interface updates this list in the same change.
  it('exports exactly these values', () => {
    expect(Object.keys(core).toSorted()).toEqual([
      'CURRENCY_CODES',
      'ERROR_CODES',
      'ID_PREFIXES',
      'InvariantError',
      'andThen',
      'appError',
      'applyPatch',
      'assertNever',
      'compressPatch',
      'createSeededRandom',
      'createUuidV7Generator',
      'currencyExponent',
      'decimalAmount',
      'decodeTypeId',
      'encodeTypeId',
      'err',
      'handleFromTitle',
      'handleWithNumber',
      'invariant',
      'isCurrencyCode',
      'isErr',
      'isIdPrefix',
      'isOk',
      'isUuid',
      'jsonPointer',
      'manualClock',
      'mapError',
      'mapResult',
      'money',
      'moneyEquals',
      'nextFreeHandle',
      'notFoundError',
      'ok',
      'omit',
      'optionFilterValue',
      'parseCurrencyCode',
      'parseMoney',
      'parseOptionFilterValue',
      'parseTypeId',
      'parseUuid',
      'systemClock',
      'unwrap',
      'unwrapOr',
      'uuidFromBytes',
      'uuidToBytes',
      'validationError',
      'webCryptoRandom',
      'zeroMoney',
    ]);
  });
});
