// Versions that are written in more than one place must agree. Each image installs pnpm itself and
// starts from a Node.js image, so a change to package.json or .nvmrc must reach the Dockerfiles.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

function read(path: string): string {
  return readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
}

const DOCKERFILES = ['apps/api/Dockerfile', 'apps/storefront/Dockerfile'];

const packageManager = (JSON.parse(read('package.json')) as { packageManager: string })
  .packageManager;
const nodeMajor = read('.nvmrc').trim().split('.')[0] ?? 'missing';

describe.each(DOCKERFILES)('%s', (path) => {
  const dockerfile = read(path);

  it('installs the pnpm version of package.json', () => {
    const version = /^ARG PNPM_VERSION=(\S+)$/m.exec(dockerfile)?.[1];
    expect(`pnpm@${version ?? 'missing'}`).toBe(packageManager);
  });

  it('starts every stage from the Node.js major version of .nvmrc, pinned by digest', () => {
    const stages = new Set<string>();
    const images: string[] = [];
    for (const [, from = '', stage] of dockerfile.matchAll(/^FROM (\S+)(?: AS (\S+))?$/gm)) {
      // `FROM runtime AS worker` continues an earlier stage rather than naming an image.
      if (!stages.has(from)) images.push(from);
      if (stage !== undefined) stages.add(stage);
    }
    expect(images.length).toBeGreaterThan(1);
    const pinned = new RegExp(`^node:${nodeMajor}\\.\\d+\\.\\d+-[a-z]+-slim@sha256:[0-9a-f]{64}$`);
    for (const image of images) expect(image).toMatch(pinned);
  });

  it('runs the application as the unprivileged node user', () => {
    expect(dockerfile).toMatch(/^USER node$/m);
    expect(dockerfile).not.toMatch(/^USER root$/m);
  });
});

/** The check names the jobs of a workflow report: their `name`, once per matrix image. */
function checkNames(workflow: string): string[] {
  const names: string[] = [];
  const images = [...workflow.matchAll(/^ {10}- image: (\S+)$/gm)].map((match) => match[1]);
  for (const [, name = ''] of workflow.matchAll(/^ {4}name: (.+)$/gm)) {
    if (name.includes('${{ matrix.image }}')) {
      for (const image of images) names.push(name.replace('${{ matrix.image }}', image ?? ''));
    } else {
      names.push(name);
    }
  }
  return names;
}

describe('required status checks', () => {
  const ruleset = JSON.parse(read('.github/rulesets/main-checks.json')) as {
    rules: { type: string; parameters?: { required_status_checks?: { context: string }[] } }[];
  };
  const required = ruleset.rules
    .flatMap((rule) => rule.parameters?.required_status_checks ?? [])
    .map((check) => check.context);

  it('are exactly the jobs of the CI and security workflows', () => {
    const jobs = [
      ...checkNames(read('.github/workflows/ci.yml')),
      ...checkNames(read('.github/workflows/security.yml')),
    ];
    expect(jobs.length).toBeGreaterThan(10);
    expect([...required].sort()).toEqual([...jobs].sort());
  });
});
