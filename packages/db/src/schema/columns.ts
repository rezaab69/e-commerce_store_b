// Column types shared by the schema folders.
import { customType } from 'drizzle-orm/pg-core';

/** Case-insensitive text (data model §1.4), from the `citext` extension of the bootstrap. */
export const citext = customType<{ data: string }>({ dataType: () => 'citext' });

/** Bytes, such as ciphertext. */
export const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
