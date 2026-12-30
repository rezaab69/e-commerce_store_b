// `sb-theme check`: what the platform checks of a submission, and what it cannot, because that
// needs the theme's code to run: whether the manifest is the code's, and whether sections render.
import { isDeepStrictEqual } from 'node:util';

import { checkTheme, formatIssue, type ThemeReport } from '@sb/theme-check';

import { readThemeFolder } from './folder.ts';
import type * as Preview from './preview/check.tsx';
import { loadTheme, previewModule, serveTheme } from './vite.ts';

export interface FolderReport extends ThemeReport {
  /** One line for each problem; none when the theme may be submitted. */
  readonly problems: readonly string[];
}

export async function checkFolder(folder: string): Promise<FolderReport> {
  const files = readThemeFolder(folder);
  const report = checkTheme(files);
  const problems = report.issues.map(formatIssue);
  // Code that the platform would refuse is not run here either.
  if (problems.length > 0) return { ...report, problems };
  const vite = await serveTheme(folder);
  try {
    const { manifestOf, renderProblems } = await previewModule<typeof Preview>(vite, 'check.tsx');
    const theme = await loadTheme(vite);
    // Compared as data: a formatter may have been over the file.
    if (
      !isDeepStrictEqual(JSON.parse(manifestOf(theme)), JSON.parse(files['manifest.json'] ?? ''))
    ) {
      problems.push('manifest.json  It is not the manifest of this code. Run sb-theme manifest.');
    }
    problems.push(...(await renderProblems(theme)));
  } catch (error) {
    problems.push(`src/theme.tsx  ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await vite.close();
  }
  return { ...report, problems };
}

/** The manifest of the folder's code. */
export async function manifestOfFolder(folder: string): Promise<string> {
  const vite = await serveTheme(folder);
  try {
    const { manifestOf } = await previewModule<typeof Preview>(vite, 'check.tsx');
    return manifestOf(await loadTheme(vite));
  } finally {
    await vite.close();
  }
}
