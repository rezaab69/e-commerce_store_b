// Submitting a theme for review (P8.4.4; ADR-028): who may, and under which name. What the check
// itself finds is proven in `@sb/theme-check`, the constraints by the integration tests.
import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';
import { BASE_THEME } from '@sb/theme-base/package';
import type { ThemeManifest } from '@sb/theme-sdk/document';
import { describe, expect, it, vi } from 'vitest';

import {
  type NewSubmission,
  type SubmissionDependencies,
  type SubmissionRepository,
  ThemeSubmissions,
} from './submissions.ts';

const clock = manualClock(new Date('2026-12-29T09:00:00Z'));
const ids = createUuidV7Generator({ clock });
const STORE = ids.next();
const PARTNER = ids.next();
const FILES = { 'theme.json': '{}' };
const manifest: ThemeManifest = { ...BASE_THEME.manifest, name: 'aurora', version: '1.2.0' };

function bed(overrides: Partial<SubmissionDependencies> = {}, taken = new Set<string>()) {
  const added: NewSubmission[] = [];
  const accepted = new Map<Uuid, ThemeManifest>();
  const submissions: SubmissionRepository = {
    acceptedManifest: (organizationId) => Promise.resolve(accepted.get(organizationId) ?? null),
    isTakenByAnother: (_organizationId, slug) => Promise.resolve(taken.has(slug)),
    add: (submission) => {
      added.push(submission);
      return Promise.resolve(true);
    },
    ofOrganization: () => Promise.resolve([]),
  };
  const check = vi.fn<SubmissionDependencies['check']>(() =>
    Promise.resolve({
      issues: [],
      errors: [],
      theme: { info: { slug: 'aurora', name: 'Aurora', defaultLocale: 'en' }, manifest },
    }),
  );
  const useCase = new ThemeSubmissions({
    submissions,
    clock,
    ids,
    partnerOf: (storeId) => Promise.resolve(storeId === STORE ? PARTNER : null),
    isShipped: (slug) => Promise.resolve(slug === 'base'),
    slugOf: () => Promise.resolve('aurora'),
    check,
    ...overrides,
  });
  return { accepted, added, check, useCase };
}

describe('ThemeSubmissions', () => {
  it('takes a theme that passes the check, for the partner of the store', async () => {
    const { added, useCase } = bed();

    expect(await useCase.submit(STORE, FILES)).toMatchObject({
      ok: true,
      value: { slug: 'aurora', name: 'Aurora', version: '1.2.0', status: 'waiting', note: null },
    });
    expect(added).toMatchObject([{ organizationId: PARTNER, files: FILES, manifest }]);
  });

  it('refuses a store that is no development store of a partner, and checks nothing', async () => {
    const { check, useCase } = bed();

    expect(await useCase.submit(ids.next(), FILES)).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { reason: 'development_store_required' } },
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('says what is wrong, with its place', async () => {
    const errors = [{ path: 'src/a.ts:3', code: 'syntax_error', message: 'Broken.' }];
    const { added, useCase } = bed({
      check: () => Promise.resolve({ issues: [], errors, theme: null }),
    });

    expect(await useCase.submit(STORE, FILES)).toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: errors },
    });
    expect(added).toEqual([]);
  });

  it('compares with the version accepted before', async () => {
    const { accepted, check, useCase } = bed({ isShipped: () => Promise.resolve(true) });
    accepted.set(PARTNER, manifest);

    // The platform ships the theme by now, which is this partner's own.
    expect(await useCase.submit(STORE, FILES)).toMatchObject({ ok: true });
    expect(check).toHaveBeenCalledWith(FILES, manifest);
  });

  it.each([
    ['the platform', bed({ isShipped: () => Promise.resolve(true) })],
    ['another partner', bed({}, new Set(['aurora']))],
  ])('refuses the name of a theme of %s', async (_who, { added, useCase }) => {
    expect(await useCase.submit(STORE, FILES)).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'theme_name_taken' } },
    });
    expect(added).toEqual([]);
  });
});
