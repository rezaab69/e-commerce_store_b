// Whether the stores' stored designs stay valid with the themes of this change (storefront §13):
// a minor version of a theme reaches every store with the deployment, so it may only add. A major
// that stores may be on stays in the build beside the next one, until none is.
import { breakingChanges, type ThemeManifest } from '@sb/theme-sdk/document';

export interface ThemeProblem {
  /** The theme and its major, such as `base 1`. */
  readonly theme: string;
  readonly path: string;
  readonly code: ReturnType<typeof breakingChanges>[number]['code'] | 'major_removed';
}

const titleOf = ({ name, major }: ThemeManifest): string => `${name} ${String(major)}`;

export function themeProblems(
  before: readonly ThemeManifest[],
  after: readonly ThemeManifest[],
): readonly ThemeProblem[] {
  return before.flatMap((previous): ThemeProblem[] => {
    const theme = titleOf(previous);
    const next = after.find((manifest) => titleOf(manifest) === theme);
    if (next === undefined) return [{ theme, path: '', code: 'major_removed' }];
    return breakingChanges(previous, next).map((change) => ({ theme, ...change }));
  });
}

const EXPLANATIONS: Readonly<Record<ThemeProblem['code'], string>> = {
  version_not_raised: 'the manifest changed, so the version has to be higher',
  setting_removed: 'the setting is gone',
  setting_retyped: 'the setting is of another kind',
  setting_tightened: 'the setting allows less than before',
  section_removed: 'the section is gone',
  section_tightened: 'the section takes fewer blocks, or goes in fewer places',
  block_removed: 'the block is gone',
  block_tightened: 'the block may be used less often',
  color_scheme_removed: 'a color scheme is gone',
  major_removed: 'this major version is no longer shipped, and stores may still be on it',
};

export function formatThemeProblems(problems: readonly ThemeProblem[]): string {
  return [
    ...problems.map(({ theme, path, code }) =>
      [theme, path, EXPLANATIONS[code]].filter((part) => part !== '').join('  '),
    ),
    '',
    'Stores have designs that these versions would break. Add instead of taking away, or make a',
    'new major version with a migration, beside the one the stores are on.',
  ].join('\n');
}
