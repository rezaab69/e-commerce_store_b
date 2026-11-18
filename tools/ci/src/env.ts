// The settings of the gates, and the only module here that reads the process environment
// (engineering standards §4.2). Both variables are set by the tools that run the gates.
import { validateEnv } from '@sb/config/env';
import { z } from 'zod';

const ciEnvSchema = z.object({
  /** The pnpm executable; pnpm sets it for the scripts it runs. */
  npm_execpath: z.string().optional(),
  /** GitHub Actions: the file that a job's summary is appended to. */
  GITHUB_STEP_SUMMARY: z.string().optional(),
});

export const env = validateEnv(ciEnvSchema, process.env);
