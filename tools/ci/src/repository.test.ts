// Versions that are written in more than one place must agree. Each image installs pnpm itself and
// starts from a Node.js image, so a change to package.json or .nvmrc must reach the Dockerfiles.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

function read(path: string): string {
  return readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
}

const DOCKERFILES = ['apps/api/Dockerfile', 'apps/storefront/Dockerfile', 'apps/web/Dockerfile'];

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

/** The check names the jobs of a workflow report: their `name`, once per entry of their matrix. */
function checkNames(workflow: string): string[] {
  // An axis is a list of its own (`project: [a, b]`) or in the entries of `include`, of one axis
  // (`- image: a`) or more (`- { project: a, browser: b }`).
  const axes = new Map<string, string[]>();
  for (const [, axis = '', entries = ''] of workflow.matchAll(/^ {8}(\w+): \[(.+)\]$/gm)) {
    axes.set(axis, entries.split(', '));
  }
  const add = (axis: string, entry: string) => axes.set(axis, [...(axes.get(axis) ?? []), entry]);
  for (const [, axis = '', entry = ''] of workflow.matchAll(/^ {10}- (\w+): (\S+)$/gm)) {
    add(axis, entry);
  }
  for (const [, entries = ''] of workflow.matchAll(/^ {10}- \{ (.+) \}$/gm)) {
    for (const [, axis = '', entry = ''] of entries.matchAll(/(\w+): ([^\s,]+)/g)) add(axis, entry);
  }
  return [...workflow.matchAll(/^ {4}name: (.+)$/gm)].flatMap(([, name = '']) => {
    const [expression = '', axis = ''] = /\$\{\{ matrix\.(\w+) \}\}/.exec(name) ?? [];
    if (expression === '') return [name];
    const entries = axes.get(axis) ?? [];
    expect(entries.length, `the matrix of ${name}`).toBeGreaterThan(0);
    return entries.map((entry) => name.replace(expression, entry));
  });
}

// Its files are served by Caddy: only the build stage is a Node.js image.
describe.each(['admin', 'platform-admin'])('apps/%s/Dockerfile', (app) => {
  const dockerfile = read(`apps/${app}/Dockerfile`);

  it('builds with the pnpm and Node.js versions of the repository', () => {
    const version = /^ARG PNPM_VERSION=(\S+)$/m.exec(dockerfile)?.[1];
    expect(`pnpm@${version ?? 'missing'}`).toBe(packageManager);
    expect(dockerfile).toMatch(
      new RegExp(
        `^FROM node:${nodeMajor}\\.\\d+\\.\\d+-[a-z]+-slim@sha256:[0-9a-f]{64} AS build$`,
        'm',
      ),
    );
  });

  it('serves them from an image pinned by digest, as an unprivileged user', () => {
    expect(dockerfile).toMatch(
      new RegExp(`^FROM caddy:\\d+\\.\\d+\\.\\d+-alpine@sha256:[0-9a-f]{64} AS ${app}$`, 'm'),
    );
    expect(dockerfile).toMatch(/^USER 1000:1000$/m);
  });
});

describe('the server of staging', () => {
  /** The images of a compose file that are not the platform's own. */
  const images = (path: string) =>
    new Map(
      [...read(path).matchAll(/^ {4}image: ([^\s:$]+):(\S+)$/gm)].map(
        ([, name = '', version = '']) => [name, version] as const,
      ),
    );

  it('runs the versions of the services that development runs', () => {
    const local = images('infra/docker/compose.yaml');
    const server = images('infra/staging/compose.platform.yaml');
    expect(local.size).toBeGreaterThan(5);
    for (const [name, version] of local) expect([name, server.get(name)]).toEqual([name, version]);
  });

  it('publishes nothing but the edge to the outside', () => {
    const ports = [
      ...read('infra/staging/compose.platform.yaml').matchAll(/'([^'\s]*:\d+(?:\/udp)?)'/g),
    ]
      .map(([, port = '']) => port)
      .filter((port) => port.includes('${SB_') && port.includes('PORT'));
    const open = ports.filter((port) => !port.startsWith('127.0.0.1:'));
    expect(ports.length).toBeGreaterThan(open.length);
    expect(open).toEqual([
      '${SB_HTTP_PORT:-80}:80',
      '${SB_HTTPS_PORT:-443}:443',
      '${SB_HTTPS_PORT:-443}:443/udp',
    ]);
    expect(read('infra/staging/compose.app.yaml')).not.toMatch(/^ +ports:/m);
  });
});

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
