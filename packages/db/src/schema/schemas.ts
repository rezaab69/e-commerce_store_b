import { pgSchema } from 'drizzle-orm/pg-core';

/** The control plane: no store column, authorized by the application (data model §1.1). */
export const platformSchema = pgSchema('platform');

/** The data plane: every table belongs to one store, under forced row-level security. */
export const tenantSchema = pgSchema('tenant');
