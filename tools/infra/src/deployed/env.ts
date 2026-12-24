// Settings of the tasks of a deployment, and the only module here that reads them (engineering
// standards §4.2). infra/staging/bin/storebuilder writes them (`tasks.env`).
import { envSecret, envUrl, validateEnv } from '@sb/config/env';
import { z } from 'zod';

const settingsSchema = z.object({
  PLATFORM_DOMAIN: z.string().min(1),
  STORES_DOMAIN: z.string().min(1),
  MEILISEARCH_URL: envUrl({ protocols: ['http', 'https'] }),
  MEILISEARCH_MASTER_KEY: envSecret({ minLength: 16 }),
  STORAGE_ENDPOINT: envUrl({ protocols: ['http', 'https'] }),
  STORAGE_BUCKET: z.string().min(1),
  STORAGE_ACCESS_KEY_ID: z.string().min(1),
  STORAGE_SECRET_ACCESS_KEY: envSecret({ minLength: 16 }),
  MAIL_URL: envUrl({ protocols: ['http'] }),
  /** Of the account whose store the check buys from. */
  CHECK_PASSWORD: envSecret({ minLength: 16 }),
});

export type DeployedEnv = Readonly<z.output<typeof settingsSchema>>;

export function readDeployedEnv(): DeployedEnv {
  return validateEnv(settingsSchema, process.env);
}
