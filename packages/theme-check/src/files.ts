// What a theme is made of when it is submitted (ADR-028): text files and nothing else, in one JSON
// document. There is no archive to unpack, no binary to look inside, and nothing to install.
import { z } from 'zod';

/** The version of the submission's format. */
export const SUBMISSION_FORMAT = 1;

export const THEME_LIMITS = Object.freeze({
  files: 300,
  /** Characters of one file. */
  file: 200_000,
  /** Bytes of the whole submission, which has to fit in one request to the API (1 MiB). */
  total: 1_000_000,
});

/** The theme's files by their path from its folder. */
export type ThemeFiles = Readonly<Record<string, string>>;

export const themeSubmissionSchema = z.strictObject({
  format: z.literal(SUBMISSION_FORMAT),
  files: z.record(z.string().min(1).max(200), z.string().max(THEME_LIMITS.file)),
});

export type ThemeSubmission = z.infer<typeof themeSubmissionSchema>;

/** The document that is submitted. */
export const submissionOf = (files: ThemeFiles): string =>
  JSON.stringify({ format: SUBMISSION_FORMAT, files });

export const submissionSize = (files: ThemeFiles): number =>
  new TextEncoder().encode(submissionOf(files)).length;

/** Who the theme is for people, beside its manifest. */
export const themeInfoSchema = z.strictObject({
  /** The theme's name in its manifest and its address, such as `aurora`. */
  slug: z
    .string()
    .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
    .max(40),
  name: z.string().trim().min(1).max(60),
  defaultLocale: z.string().regex(/^[a-z]{2,3}$/),
});

export type ThemeInfo = z.infer<typeof themeInfoSchema>;

export const INFO_FILE = 'theme.json';
export const MANIFEST_FILE = 'manifest.json';
export const ENTRY_FILE = 'src/theme.tsx';
/** Exports `migrations`, for a theme whose major versions convert designs of the ones before. */
export const MIGRATIONS_FILE = 'src/migrations.ts';

const NAME = String.raw`[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*`;
const SOURCE = new RegExp(String.raw`^src/(?:${NAME}/)*${NAME}\.tsx?$`);
const TEMPLATE = new RegExp(String.raw`^templates/(${NAME})\.json$`);
const LOCALE = /^locales\/([a-z]{2,3})\.json$/;
const TEST = /\.(?:test|spec|test-d)\.tsx?$/;

export const isSource = (path: string): boolean => SOURCE.test(path) && !TEST.test(path);

/** The template a file holds, such as `group.header`; `null` for another file. */
export const templateKeyOf = (path: string): string | null => TEMPLATE.exec(path)?.[1] ?? null;

export const localeOf = (path: string): string | null => LOCALE.exec(path)?.[1] ?? null;

/** Whether a file is part of a theme's submission. Tests and tooling stay with the partner. */
export function isThemeFile(path: string): boolean {
  return (
    path === INFO_FILE ||
    path === MANIFEST_FILE ||
    path === 'README.md' ||
    isSource(path) ||
    templateKeyOf(path) !== null ||
    localeOf(path) !== null
  );
}
