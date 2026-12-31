// Entry point of the pipeline's gates, run through the root package.json: pnpm coverage:report,
// check:budgets, security:audit, security:licenses, security:secrets, security:code,
// security:workflows, alerts:check, api:diff, themes:diff, themes:import and i18n:changed.
// The decisions are made by the tested modules next to this file; this one only connects them to
// pnpm, Docker, Git and the file system. Node.js runs it directly through type stripping.
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { systemClock } from '@sb/core';
import { themeSubmissionSchema } from '@sb/theme-check';
import type { ThemeManifest } from '@sb/theme-sdk/document';
import { z } from 'zod';

import { runbookProblems } from './alerts.ts';
import { auditPassed, evaluateAudit, formatAuditReport, parsePnpmAudit } from './audit.ts';
import { formatBudgetResult, measureBudget } from './budgets.ts';
import { formatSeverityLevels, planContractDiff } from './contracts.ts';
import {
  type PackageCoverage,
  coveragePassed,
  evaluateCoverage,
  formatCoverageTable,
  parseCoverageSummary,
  readCoverageFloors,
} from './coverage.ts';
import { env } from './env.ts';
import { checkLicenses, formatLicenseReport, parsePnpmLicenses } from './licenses.ts';
import { AUDIT_POLICY, BUDGETS, CONTRACT_DIFF_POLICY, LICENSE_POLICY } from './policy.ts';
import { type RunOptions, type RunResult, run } from './process.ts';
import { importTheme } from './theme-import.ts';
import { formatThemeProblems, themeProblems } from './themes.ts';
import { outdatedTranslations } from './translations.ts';
import {
  SEVERITY_LEVELS_FILE,
  type Scanner,
  alertRuleArgs,
  codeScanArgs,
  contractDiffArgs,
  scannerImage,
  secretScanArgs,
  workflowAuditArgs,
  shellLintArgs,
  workflowLintArgs,
} from './scanners.ts';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');

const USAGE = `Usage: node tools/ci/src/cli.ts <command>

Commands (each has a root script):
  coverage         Coverage of every package against its floors   pnpm coverage:report
  budgets          Initial JavaScript against the bundle budgets  pnpm check:budgets
  audit            Known vulnerabilities in the dependencies      pnpm security:audit
  licenses         Dependency licenses against the policy         pnpm security:licenses
  secrets          Secrets anywhere in the Git history            pnpm security:secrets
  code             Static analysis of the code                    pnpm security:code
  workflows        Correctness and security of the workflows      pnpm security:workflows
  alerts           Alert rules, their tests and runbooks          pnpm alerts:check
  contracts [ref]  Breaking API changes against ref (origin/main) pnpm api:diff [ref]
  themes [ref]     Theme versions that break stores since ref     pnpm themes:diff [ref]
  import-theme <file> <author>  An accepted submission into themes/   pnpm themes:import
  translations [ref]  Texts whose English alone changed since ref pnpm i18n:changed [ref]
`;

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

/** Appends Markdown to the job summary when the gate runs in GitHub Actions. */
function summarize(title: string, body: string, preformatted = true): void {
  if (env.GITHUB_STEP_SUMMARY === undefined) return;
  const content = preformatted ? `\`\`\`text\n${body}\n\`\`\`` : body;
  appendFileSync(env.GITHUB_STEP_SUMMARY, `## ${title}\n\n${content}\n\n`);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function pnpm(args: readonly string[], options: RunOptions = {}): RunResult {
  const executable = env.npm_execpath;
  if (executable === undefined) {
    throw new Error('Run this through pnpm, for example `pnpm security:audit`.');
  }
  // pnpm is a native executable from version 12; older ones are a JavaScript file.
  return /\.[cm]?js$/.test(executable)
    ? run(process.execPath, [executable, ...args], options)
    : run(executable, args, options);
}

function docker(args: readonly string[]): number {
  return run('docker', args).code;
}

function image(scanner: Scanner): string {
  const dockerfile = readFileSync(join(ROOT, 'tools', 'ci', 'scanners.Dockerfile'), 'utf8');
  return scannerImage(dockerfile, scanner);
}

const workspaceSchema = z.array(z.looseObject({ name: z.string(), path: z.string() }));
const manifestSchema = z.looseObject({ scripts: z.record(z.string(), z.string()).optional() });

async function coverage(): Promise<number> {
  const listing = pnpm(['ls', '--recursive', '--depth', '-1', '--json'], { capture: true });
  const packages: PackageCoverage[] = [];
  for (const { name, path } of workspaceSchema.parse(JSON.parse(listing.stdout))) {
    if (resolve(path) === ROOT) continue;
    const manifest = manifestSchema.parse(readJson(join(path, 'package.json')));
    if (manifest.scripts?.test === undefined) continue;
    const configFile = join(path, 'vitest.config.ts');
    const config = existsSync(configFile)
      ? ((await import(pathToFileURL(configFile).href)) as { default: unknown }).default
      : undefined;
    const summaryFile = join(path, 'coverage', 'coverage-summary.json');
    packages.push({
      name,
      floors: readCoverageFloors(config),
      actual: existsSync(summaryFile) ? parseCoverageSummary(readJson(summaryFile)) : undefined,
    });
  }
  const rows = evaluateCoverage(packages);
  const table = formatCoverageTable(rows);
  print(table);
  summarize('Coverage', table, false);
  return coveragePassed(rows) ? 0 : 1;
}

function budgets(): number {
  let passed = true;
  const reports: string[] = [];
  for (const budget of BUDGETS) {
    const directory = join(ROOT, budget.directory);
    const manifestFile = join(directory, '.vite', 'manifest.json');
    if (!existsSync(manifestFile)) {
      reports.push(
        `${budget.name}: ${budget.directory}/.vite/manifest.json is missing; run pnpm build first.`,
      );
      passed = false;
      continue;
    }
    const result = measureBudget(budget, readJson(manifestFile), (file) =>
      readFileSync(join(directory, file)),
    );
    reports.push(formatBudgetResult(result));
    passed &&= result.passed;
  }
  const text = reports.join('\n\n');
  print(text);
  summarize('Bundle budgets', text);
  return passed ? 0 : 1;
}

function audit(): number {
  // pnpm audit exits with 1 whenever it finds an advisory; the policy decides what blocks.
  const { stdout } = pnpm(['audit', '--json'], { capture: true });
  const advisories = parsePnpmAudit(JSON.parse(stdout));
  const report = evaluateAudit(advisories, AUDIT_POLICY, systemClock.now());
  const text = formatAuditReport(report);
  print(text);
  summarize('Dependency audit', text);
  return auditPassed(report) ? 0 : 1;
}

function licenses(): number {
  const { code, stdout } = pnpm(['licenses', 'list', '--json', '--recursive'], { capture: true });
  if (code !== 0) throw new Error(`pnpm licenses list exited with code ${code}`);
  const report = checkLicenses(parsePnpmLicenses(JSON.parse(stdout)), LICENSE_POLICY);
  const text = formatLicenseReport(report);
  print(text);
  summarize('Licenses', text);
  return report.violations.length === 0 ? 0 : 1;
}

function secrets(): number {
  return docker(secretScanArgs(image('gitleaks'), ROOT));
}

function code(): number {
  return docker(codeScanArgs(image('semgrep'), ROOT));
}

const SERVER_SCRIPTS = [
  'infra/staging/bin/storebuilder',
  'infra/staging/bin/storebuilder-shim',
  'infra/staging/provision.sh',
  'infra/staging/rehearse.sh',
  'infra/staging/postgres/archive-wal.sh',
];

function workflows(): number {
  const lint = docker(workflowLintArgs(image('actionlint'), ROOT));
  const scripts = docker(shellLintArgs(image('actionlint'), ROOT, SERVER_SCRIPTS));
  const audit = docker(workflowAuditArgs(image('zizmor'), ROOT));
  return lint === 0 && scripts === 0 && audit === 0 ? 0 : 1;
}

/** Every rule file with its tests, and a runbook that exists behind every alert. */
function alerts(): number {
  const directory = join(ROOT, 'infra', 'alerts');
  const promtool = image('prometheus');
  let passed = true;
  for (const file of readdirSync(directory).filter((name) => name.endsWith('.yaml'))) {
    const isTest = file.endsWith('.test.yaml');
    if (docker(alertRuleArgs(promtool, ROOT, isTest ? 'test' : 'check', file)) !== 0)
      passed = false;
    if (isTest) continue;
    const rules = readFileSync(join(directory, file), 'utf8');
    for (const problem of runbookProblems(rules, (path) =>
      existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), 'utf8') : undefined,
    )) {
      print(`${file}: ${problem}`);
      passed = false;
    }
  }
  return passed ? 0 : 1;
}

/** Writes the OpenAPI documents of a checkout (`pnpm openapi`) and copies them to `destination`. */
function generateOpenApi(checkout: string, destination: string): void {
  const script = join('apps', 'api', 'scripts', 'openapi.ts');
  if (run(process.execPath, [script], { cwd: checkout, capture: true }).code !== 0) {
    throw new Error(`Generating the OpenAPI documents failed in ${checkout}`);
  }
  cpSync(join(checkout, 'apps', 'api', 'dist', 'openapi'), destination, { recursive: true });
}

/** API design §9: compares the contracts of this checkout with those of `base`. */
function contracts(args: readonly string[]): number {
  const base = args[0] ?? 'origin/main';
  const work = mkdtempSync(join(tmpdir(), 'sb-api-diff-'));
  const tree = join(work, 'tree');
  try {
    generateOpenApi(ROOT, join(work, 'head'));
    if (run('git', ['worktree', 'add', '--detach', tree, base], { cwd: ROOT }).code !== 0) {
      throw new Error(`Cannot check out ${base}`);
    }
    try {
      if (existsSync(join(tree, 'apps', 'api', 'scripts', 'openapi.ts'))) {
        const installed = pnpm(
          ['install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts'],
          { cwd: tree },
        );
        if (installed.code !== 0) throw new Error(`Installing ${base} failed`);
        generateOpenApi(tree, join(work, 'base'));
      } else {
        mkdirSync(join(work, 'base'));
      }
    } finally {
      run('git', ['worktree', 'remove', '--force', tree], { cwd: ROOT });
    }

    const plan = planContractDiff(readdirSync(join(work, 'base')), readdirSync(join(work, 'head')));
    const lines: string[] = [];
    let breaking = plan.removed.length > 0;
    for (const surface of plan.added) lines.push(`${surface}: new surface, nothing to compare`);
    for (const surface of plan.removed) {
      lines.push(`${surface}: removed, which breaks every client of it`);
    }
    writeFileSync(join(work, SEVERITY_LEVELS_FILE), formatSeverityLevels(CONTRACT_DIFF_POLICY));
    const oasdiff = image('oasdiff');
    for (const surface of plan.compared) {
      print(`${surface}: compared with ${base}`);
      const result = docker(contractDiffArgs(oasdiff, work, surface));
      lines.push(
        `${surface}: ${result === 0 ? 'no breaking change' : 'breaking changes, listed above'}`,
      );
      if (result !== 0) breaking = true;
    }
    const text = lines.join('\n');
    print(text);
    summarize(`API contract diff against ${base}`, text);
    return breaking ? 1 : 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The folders that hold one file per language; English is the source (docs/engineering/05). */
const TRANSLATED = [
  'packages/i18n/src/messages',
  'packages/i18n/src/legal',
  'packages/i18n/src/documents',
  'themes/base/locales',
  'themes/atelier/locales',
  'themes/bazaar/locales',
  'themes/boutique/locales',
  'apps/web/src/messages',
] as const;

/** Reads JSON files as they were at a commit; `null` for one that did not exist. */
function filesAt(ref: string): (path: string) => unknown {
  if (
    run('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: ROOT, capture: true }).code !== 0
  ) {
    throw new Error(`There is no ${ref}`);
  }
  return (path) => {
    const shown = run('git', ['show', `${ref}:${path}`], { cwd: ROOT, capture: true });
    return shown.code === 0 ? (JSON.parse(shown.stdout) as unknown) : null;
  };
}

/** The themes the build ships have a generated manifest each, which their tests keep current. */
function themes(args: readonly string[]): number {
  const ref = args[0] ?? 'origin/main';
  const then = filesAt(ref);
  const listed = run('git', ['ls-tree', '-r', '--name-only', ref, '--', 'themes/'], {
    cwd: ROOT,
    capture: true,
  }).stdout.split('\n');
  // Verified boundary: `sb-theme-manifest` wrote these files.
  const before = listed
    .filter((path) => /^themes\/[^/]+\/manifest\.json$/.test(path))
    .map((path) => then(path) as ThemeManifest);
  const after = readdirSync(join(ROOT, 'themes'))
    .map((folder) => join(ROOT, 'themes', folder, 'manifest.json'))
    .filter((path) => existsSync(path))
    .map((path) => readJson(path) as ThemeManifest);
  const problems = themeProblems(before, after);
  const report =
    problems.length === 0
      ? `${String(before.length)} themes at ${ref}: every design made for them stays valid.`
      : formatThemeProblems(problems);
  print(report);
  summarize('Theme versions', report);
  return problems.length === 0 ? 0 : 1;
}

/** For a person to read: it never fails a pipeline. */
function translations(args: readonly string[]): number {
  const ref = args[0] ?? 'origin/main';
  // A folder that did not exist at `ref` has nothing that could have changed.
  const then = filesAt(ref);
  const outdated = TRANSLATED.flatMap((folder) =>
    readdirSync(join(ROOT, folder))
      .filter((file) => file.endsWith('.json') && file !== 'en.json')
      .flatMap((file) =>
        outdatedTranslations(
          { source: then(`${folder}/en.json`), translated: then(`${folder}/${file}`) },
          {
            source: readJson(join(ROOT, folder, 'en.json')),
            translated: readJson(join(ROOT, folder, file)),
          },
        ).map((key) => `${folder}/${file}: ${key}`),
      ),
  );
  print(
    outdated.length === 0
      ? `No English text changed since ${ref} without its translation.`
      : `The English of these changed since ${ref}, and the translation did not:\n${outdated.join('\n')}`,
  );
  return 0;
}

function themeImport([file, author]: readonly string[]): number {
  if (file === undefined || author === undefined) {
    print('Usage: pnpm themes:import <submission.json> "<the partner’s name>"');
    return 2;
  }
  const { files } = themeSubmissionSchema.parse(readJson(resolve(file)));
  const imported = importTheme(files, author);
  if (!imported.ok) {
    print(imported.problems.join('\n'));
    return 1;
  }
  const { theme } = imported;
  const folder = join(ROOT, theme.folder);
  // An update replaces the theme's own files; Git shows what became of them.
  for (const own of ['src', 'locales', 'templates']) {
    rmSync(join(folder, own), { recursive: true, force: true });
  }
  for (const [path, text] of Object.entries(theme.files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  print([`Wrote ${theme.folder}. Next:`, ...theme.steps.map((step) => `- ${step}`)].join('\n'));
  return 0;
}

const COMMANDS: Readonly<Record<string, (args: readonly string[]) => number | Promise<number>>> = {
  coverage,
  budgets,
  audit,
  licenses,
  secrets,
  code,
  workflows,
  alerts,
  contracts,
  themes,
  'import-theme': themeImport,
  translations,
};

const [command, ...args] = process.argv.slice(2);
const handler = command === undefined ? undefined : COMMANDS[command];
if (handler === undefined) {
  process.stderr.write(USAGE);
  process.exitCode = 2;
} else {
  try {
    process.exitCode = await handler(args);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
