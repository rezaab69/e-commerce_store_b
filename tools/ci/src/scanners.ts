/**
 * The scanners run in containers, so the same versions run on every machine and in the pipeline,
 * and nothing needs to be installed but Docker. Their images are the stages of
 * tools/ci/scanners.Dockerfile, pinned by digest and updated by Dependabot.
 */
export const SCANNERS = [
  'gitleaks',
  'semgrep',
  'actionlint',
  'zizmor',
  'oasdiff',
  'prometheus',
] as const;
export type Scanner = (typeof SCANNERS)[number];

const FROM_STAGE = /^\s*FROM\s+(\S+)\s+AS\s+(\S+)\s*$/i;

/** The image of every named stage of a Dockerfile, by lower-case stage name. */
export function parseStageImages(dockerfile: string): Map<string, string> {
  const images = new Map<string, string>();
  for (const line of dockerfile.split(/\r?\n/)) {
    const match = FROM_STAGE.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      images.set(match[2].toLowerCase(), match[1]);
    }
  }
  return images;
}

export function scannerImage(dockerfile: string, scanner: Scanner): string {
  const image = parseStageImages(dockerfile).get(scanner);
  if (image === undefined) throw new Error(`scanners.Dockerfile has no stage named ${scanner}`);
  if (!image.includes('@sha256:')) {
    throw new Error(`The image of ${scanner} is not pinned by digest: ${image}`);
  }
  return image;
}

/**
 * gitleaks over the whole Git history, so a secret committed and removed later is still found.
 * Reviewed false positives are listed by fingerprint in .gitleaksignore.
 */
export function secretScanArgs(image: string, repository: string): string[] {
  return [
    'run',
    '--rm',
    '--volume',
    `${repository}:/repo:ro`,
    // Git refuses a repository that belongs to another user unless it is marked as safe.
    '--env',
    'GIT_CONFIG_COUNT=1',
    '--env',
    'GIT_CONFIG_KEY_0=safe.directory',
    '--env',
    'GIT_CONFIG_VALUE_0=/repo',
    image,
    'git',
    '/repo',
    '--redact',
    '--no-banner',
    '--no-color',
    '--gitleaks-ignore-path',
    '/repo/.gitleaksignore',
  ];
}

/** Semgrep's community rulesets for the languages and files of this repository. */
export const SEMGREP_RULESETS = [
  'p/javascript',
  'p/typescript',
  'p/react',
  'p/nodejsscan',
  'p/dockerfile',
  'p/github-actions',
] as const;

/** Semgrep static analysis; paths it skips are listed in .semgrepignore. */
export function codeScanArgs(image: string, repository: string): string[] {
  return [
    'run',
    '--rm',
    '--volume',
    `${repository}:/src:ro`,
    '--workdir',
    '/src',
    image,
    'semgrep',
    'scan',
    ...SEMGREP_RULESETS.flatMap((ruleset) => ['--config', ruleset]),
    '--metrics=off',
    '--disable-version-check',
    '--error',
  ];
}

/** promtool: `check` reads the rules of infra/alerts, `test` runs their tests. */
export function alertRuleArgs(
  image: string,
  repository: string,
  action: 'check' | 'test',
  file: string,
): string[] {
  return [
    'run',
    '--rm',
    '--network',
    'none',
    '--volume',
    `${repository}/infra/alerts:/alerts:ro`,
    '--entrypoint',
    'promtool',
    image,
    action,
    'rules',
    `/alerts/${file}`,
  ];
}

/** actionlint: the syntax, expressions and shell scripts (shellcheck) of the workflows. */
export function workflowLintArgs(image: string, repository: string): string[] {
  return [
    'run',
    '--rm',
    '--volume',
    `${repository}:/repo:ro`,
    '--workdir',
    '/repo',
    image,
    '-no-color',
    '-oneline',
  ];
}

/** shellcheck, which actionlint's image carries, on the scripts a server runs (P0-WP8). */
export function shellLintArgs(
  image: string,
  repository: string,
  scripts: readonly string[],
): string[] {
  return [
    'run',
    '--rm',
    '--volume',
    `${repository}:/repo:ro`,
    '--workdir',
    '/repo',
    '--entrypoint',
    'shellcheck',
    image,
    '--external-sources',
    '--source-path=SCRIPTDIR',
    ...scripts,
  ];
}

/**
 * zizmor: security problems of the workflows, such as template injection, unpinned actions,
 * credentials left in the checkout and excessive permissions. Offline: it needs no GitHub token.
 */
export function workflowAuditArgs(image: string, repository: string): string[] {
  return [
    'run',
    '--rm',
    '--volume',
    `${repository}:/repo:ro`,
    image,
    '--offline',
    '--no-progress',
    '--color=never',
    '/repo/.github',
  ];
}

/** The oasdiff severity levels written into the compared directory (`formatSeverityLevels`). */
export const SEVERITY_LEVELS_FILE = 'severity-levels.txt';

/**
 * oasdiff between `<directory>/base/<surface>.json` and `<directory>/head/<surface>.json`, with
 * the levels of `<directory>/severity-levels.txt`.
 */
export function contractDiffArgs(image: string, directory: string, surface: string): string[] {
  return [
    'run',
    '--rm',
    '--volume',
    `${directory}:/specs:ro`,
    image,
    'breaking',
    `/specs/base/${surface}.json`,
    `/specs/head/${surface}.json`,
    '--fail-on',
    'ERR',
    '--severity-levels',
    `/specs/${SEVERITY_LEVELS_FILE}`,
  ];
}
