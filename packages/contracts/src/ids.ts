// Public identifiers in contracts (data model §1.2): a TypeID of one entity, validated by pattern
// so that it stays a plain string in JSON Schema. A handler decodes it with `decodeTypeId`.
import { ID_PREFIXES, type IdEntity } from '@sb/core';
import { z } from 'zod';

/** 26 base32 digits; the first carries only three bits of the UUID, so it is at most 7. */
const SUFFIX = '[0-7][0-9a-hjkmnp-tv-z]{25}';

/** The identifier of `entity`, for example `ses_01h455vb4pex5vsknk084sn02q` for a session. */
export function typeIdSchema(entity: IdEntity): z.ZodString {
  const prefix = ID_PREFIXES[entity];
  return z
    .string()
    .regex(new RegExp(`^${prefix}_${SUFFIX}$`))
    .meta({ examples: [`${prefix}_01h455vb4pex5vsknk084sn02q`] });
}
