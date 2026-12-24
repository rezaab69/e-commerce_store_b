import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  SCANNERS,
  SEMGREP_RULESETS,
  codeScanArgs,
  contractDiffArgs,
  parseStageImages,
  scannerImage,
  secretScanArgs,
  alertRuleArgs,
  workflowAuditArgs,
  shellLintArgs,
  workflowLintArgs,
} from './scanners.ts';

const DOCKERFILE = [
  '# comment',
  'FROM example/one:1.0@sha256:aaaa AS first',
  'from example/two:2.0 as Second',
  'FROM example/three:3.0',
  '',
].join('\n');

describe('parseStageImages', () => {
  it('reads the image of every named stage', () => {
    expect(parseStageImages(DOCKERFILE)).toEqual(
      new Map([
        ['first', 'example/one:1.0@sha256:aaaa'],
        ['second', 'example/two:2.0'],
      ]),
    );
  });
});

describe('scannerImage', () => {
  it('returns the image of the stage named after the scanner', () => {
    expect(scannerImage('FROM x/gitleaks:v1@sha256:abc AS gitleaks', 'gitleaks')).toBe(
      'x/gitleaks:v1@sha256:abc',
    );
  });

  it('refuses a scanner without a stage', () => {
    expect(() => scannerImage(DOCKERFILE, 'semgrep')).toThrow(/no stage named semgrep/);
  });

  it('refuses an image that is not pinned by digest', () => {
    expect(() => scannerImage('FROM x/semgrep:1 AS semgrep', 'semgrep')).toThrow(
      /semgrep is not pinned by digest/,
    );
  });

  it('finds every scanner, pinned by digest, in tools/ci/scanners.Dockerfile', () => {
    const text = readFileSync(new URL('../scanners.Dockerfile', import.meta.url), 'utf8');
    for (const scanner of SCANNERS) {
      expect(scannerImage(text, scanner)).toMatch(/:[^@]+@sha256:[0-9a-f]{64}$/);
    }
  });
});

describe('secretScanArgs', () => {
  it('scans the Git history of a read-only copy, redacted, with the reviewed findings ignored', () => {
    expect(secretScanArgs('gitleaks-image', '/work/repo')).toEqual([
      'run',
      '--rm',
      '--volume',
      '/work/repo:/repo:ro',
      '--env',
      'GIT_CONFIG_COUNT=1',
      '--env',
      'GIT_CONFIG_KEY_0=safe.directory',
      '--env',
      'GIT_CONFIG_VALUE_0=/repo',
      'gitleaks-image',
      'git',
      '/repo',
      '--redact',
      '--no-banner',
      '--no-color',
      '--gitleaks-ignore-path',
      '/repo/.gitleaksignore',
    ]);
  });
});

describe('codeScanArgs', () => {
  it('scans a read-only copy with every ruleset, without telemetry, failing on a finding', () => {
    const args = codeScanArgs('semgrep-image', '/work/repo');
    expect(args.slice(0, 7)).toEqual([
      'run',
      '--rm',
      '--volume',
      '/work/repo:/src:ro',
      '--workdir',
      '/src',
      'semgrep-image',
    ]);
    expect(args).toEqual(expect.arrayContaining(['--metrics=off', '--error']));
    for (const ruleset of SEMGREP_RULESETS) {
      expect(args.join(' ')).toContain(`--config ${ruleset}`);
    }
  });
});

describe('alertRuleArgs', () => {
  it('runs promtool over the read-only rules, without a network', () => {
    expect(alertRuleArgs('prometheus-image', '/work/repo', 'test', 'commerce.test.yaml')).toEqual([
      'run',
      '--rm',
      '--network',
      'none',
      '--volume',
      '/work/repo/infra/alerts:/alerts:ro',
      '--entrypoint',
      'promtool',
      'prometheus-image',
      'test',
      'rules',
      '/alerts/commerce.test.yaml',
    ]);
  });
});

describe('workflowLintArgs', () => {
  it('checks the workflows of a read-only copy, with shellcheck on their scripts', () => {
    expect(workflowLintArgs('actionlint-image', '/work/repo')).toEqual([
      'run',
      '--rm',
      '--volume',
      '/work/repo:/repo:ro',
      '--workdir',
      '/repo',
      'actionlint-image',
      '-no-color',
      '-oneline',
    ]);
  });
});

describe('shellLintArgs', () => {
  it('checks the scripts of a read-only copy, with the files they read in', () => {
    const args = shellLintArgs('actionlint-image', '/work/repo', ['infra/a.sh']);
    expect(args).toContain('/work/repo:/repo:ro');
    expect(args.slice(args.indexOf('--entrypoint'))).toEqual([
      '--entrypoint',
      'shellcheck',
      'actionlint-image',
      '--external-sources',
      '--source-path=SCRIPTDIR',
      'infra/a.sh',
    ]);
  });
});

describe('workflowAuditArgs', () => {
  it('audits the workflows for security problems without calling GitHub', () => {
    expect(workflowAuditArgs('zizmor-image', '/work/repo')).toEqual([
      'run',
      '--rm',
      '--volume',
      '/work/repo:/repo:ro',
      'zizmor-image',
      '--offline',
      '--no-progress',
      '--color=never',
      '/repo/.github',
    ]);
  });
});

describe('contractDiffArgs', () => {
  it("compares the base and head documents of a surface and fails on a breaking change, at the policy's levels", () => {
    expect(contractDiffArgs('oasdiff-image', '/tmp/specs', 'admin')).toEqual([
      'run',
      '--rm',
      '--volume',
      '/tmp/specs:/specs:ro',
      'oasdiff-image',
      'breaking',
      '/specs/base/admin.json',
      '/specs/head/admin.json',
      '--fail-on',
      'ERR',
      '--severity-levels',
      '/specs/severity-levels.txt',
    ]);
  });
});
