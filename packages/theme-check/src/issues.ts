// What the check finds, with words for the command line. The codes are part of the API: a partner's
// page and the console show their own text for them.
export const THEME_ISSUES = {
  // Files.
  file_not_allowed: 'This file does not belong in a theme.',
  file_missing: 'The theme needs this file.',
  too_many_files: 'The theme has too many files.',
  too_large: 'The theme is too large.',
  invalid_json: 'This file is not valid JSON.',
  invalid_info: 'theme.json does not describe the theme as it should.',
  invalid_manifest: 'The manifest is not one that the SDK writes. Run sb-theme manifest.',
  // Code.
  syntax_error: 'The code cannot be read.',
  import_not_allowed:
    'A theme imports only @sb/theme-sdk, @sb/theme-sdk/client, react and its own files.',
  import_missing: 'The imported file is not part of the theme.',
  global_not_allowed: 'Theme code may not use this.',
  computed_global: 'Name the property of window or document: a computed one cannot be reviewed.',
  element_not_allowed: 'Use the SDK’s component, or styles, instead of this element.',
  raw_html: 'HTML goes on the page only through RichText and CustomHtml.',
  check_disabled: 'A comment that turns a check off is not accepted.',
  external_address: 'Theme code may not name an address outside the store.',
  // Text and styles.
  hard_coded_text: 'Text belongs in locales/, so that it can be translated.',
  physical_direction:
    'Use logical properties, such as margin-inline-start: stores read right to left too.',
  css_not_allowed: 'This CSS loads or runs something from elsewhere.',
  catalog_mismatch: 'Every language needs the same texts.',
  text_missing: 'The default language lacks a text that the editor shows.',
  // The design.
  invalid_template: 'A default template does not fit the manifest.',
  breaking_change: 'A minor version may only add. Make a new major version with a migration.',
  version_not_raised: 'The version has to be higher than the last one submitted.',
} as const;

export type ThemeIssueCode = keyof typeof THEME_ISSUES;

export interface ThemeIssue {
  /** The file, from the theme's folder; empty for the theme as a whole. */
  readonly file: string;
  readonly line: number | null;
  readonly code: ThemeIssueCode;
  /** What it is about: an import, a name, a text's key or a place in a document. */
  readonly detail: string;
}

/** Where it is, such as `src/theme.tsx:12`. */
export const issuePlace = ({ file, line }: ThemeIssue): string =>
  `${file === '' ? 'theme' : file}${line === null ? '' : `:${String(line)}`}`;

export const issueText = ({ code, detail }: ThemeIssue): string =>
  detail === '' ? THEME_ISSUES[code] : `${THEME_ISSUES[code]} (${detail})`;

export const formatIssue = (issue: ThemeIssue): string =>
  `${issuePlace(issue)}  ${issueText(issue)}`;
