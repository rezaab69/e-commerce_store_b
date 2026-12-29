// `@sb/theme-check`: what a theme's source may hold (storefront §14, ADR-028). Used by the
// command-line tool on a partner's machine and by the API on what they submit. It loads the
// TypeScript parser: a process that serves requests imports it when it needs it, not at start-up.
export { type CheckedTheme, checkTheme, type ThemeReport, themeSlugOf } from './check.ts';
export {
  ENTRY_FILE,
  INFO_FILE,
  isThemeFile,
  localeOf,
  MANIFEST_FILE,
  MIGRATIONS_FILE,
  SUBMISSION_FORMAT,
  submissionOf,
  templateKeyOf,
  THEME_LIMITS,
  type ThemeFiles,
  type ThemeInfo,
  themeInfoSchema,
  type ThemeSubmission,
  themeSubmissionSchema,
} from './files.ts';
export {
  formatIssue,
  issuePlace,
  issueText,
  THEME_ISSUES,
  type ThemeIssue,
  type ThemeIssueCode,
} from './issues.ts';
