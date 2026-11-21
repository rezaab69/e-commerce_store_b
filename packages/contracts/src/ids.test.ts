import { encodeTypeId, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';

const SessionId = typeIdSchema('session');
const uuid = '0190f8a4-3b2c-7d6e-8f00-123456789abc' as Uuid;

describe('typeIdSchema', () => {
  it('accepts an identifier of its entity', () => {
    const id = encodeTypeId('ses', uuid);

    expect(SessionId.parse(id)).toBe(id);
  });

  it('refuses another entity, a malformed suffix and an overflowing first digit', () => {
    expect(SessionId.safeParse(encodeTypeId('usr', uuid)).success).toBe(false);
    expect(SessionId.safeParse('ses_0123').success).toBe(false);
    expect(SessionId.safeParse('ses_01h455vb4pex5vsknk084sn0iu').success).toBe(false);
    expect(SessionId.safeParse('ses_81h455vb4pex5vsknk084sn02q').success).toBe(false);
  });

  it('documents the prefix and an example in JSON Schema', () => {
    const schema = z.toJSONSchema(SessionId) as { pattern: string; examples: string[] };

    expect(schema.pattern).toBe('^ses_[0-7][0-9a-hjkmnp-tv-z]{25}$');
    expect(schema.examples[0]).toMatch(/^ses_/);
  });
});
