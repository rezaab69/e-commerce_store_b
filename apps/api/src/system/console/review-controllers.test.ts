// The review of apps and themes without a database (P8.4.4, P8.5.2): what the routes answer, what
// is recorded with a decision, and that the partner is told of what was kept, and of nothing else.
// What the database makes of it is in console.int.test.ts.
import {
  decideAppReview,
  decideThemeReview,
  getAppReview,
  getThemeReview,
  listAppReviews,
  listThemeReviews,
  takeAppReview,
  takeDownApp,
  takeThemeReview,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, manualClock, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ListingRecord } from '../../modules/apps/index.ts';
import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { orProblem } from '../../runtime/http/problem-filter.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { AppReviewsController } from './app-reviews.controller.ts';
import type { AppReviewRecord, AppReviews } from './app-reviews.ts';
import type { ConsoleChanges, ConsoleEntry } from './console-changes.ts';
import { ThemeReviewsController } from './theme-reviews.controller.ts';
import type { ReviewRecord, ThemeReviews } from './theme-reviews.ts';

const AT = new Date('2026-12-29T10:00:00.000Z');
const ID = '01938c1a-7b00-7000-8000-000000000001' as Uuid;
const LISTED_ID = '01938c1a-7b00-7000-8000-000000000002' as Uuid;
const ORGANIZATION = '01938c1a-7b00-7000-8000-000000000003' as Uuid;
const STAFF: StaffContext = { userId: ID, email: 'ada@example.com', role: 'admin' };
const partner = { name: 'Studio North', contactEmail: 'hi@studio.example', websiteUrl: null };
const partnerBody = {
  ...partner,
  organizationId: encodeTypeId(ID_PREFIXES.organization, ORGANIZATION),
};

const standIn = <T>(members: Partial<Record<keyof T, unknown>>): T => members as T;
const input = (parts: object) => parts as never;
const answers = (value: unknown) => vi.fn(() => Promise.resolve(value));

let entries: ConsoleEntry[];
let told: unknown[];
const changes = standIn<ConsoleChanges>({
  onPlatform: async (_staff: unknown, work: Parameters<ConsoleChanges['onPlatform']>[1]) => {
    const { entry, value } = orProblem(await work(standIn<ControlTransaction>({})));
    if (entry !== null) entries.push(entry);
    return value;
  },
});
const emails = {
  name: 'email',
  add: (_name: string, payload: unknown) => {
    told.push(payload);
    return Promise.resolve({ id: '1' });
  },
} as never;
const clock = manualClock(AT);

beforeEach(() => {
  entries = [];
  told = [];
});

describe('the review of apps', () => {
  const listing: ListingRecord = {
    id: ID,
    appId: ID,
    organizationId: ORGANIZATION,
    name: 'Loyalty',
    tagline: 'Points for every order',
    description: 'Customers collect points with every order, and spend them on the next one.',
    category: 'marketing',
    installUrl: 'https://loyalty.example.com/install',
    supportEmail: 'help@loyalty.example.com',
    privacyUrl: 'https://loyalty.example.com/privacy',
    permissions: ['products:read'],
    eventTopics: [],
    extensions: [
      {
        handle: 'points',
        name: 'Points',
        kind: 'embed',
        url: 'https://loyalty.example.com/points',
        consent: 'marketing',
      },
    ],
    status: 'waiting',
    note: null,
    createdAt: AT,
    decidedAt: null,
  };
  const review: AppReviewRecord = { listing, partner, assignedTo: null };
  const params = { submissionId: encodeTypeId(ID_PREFIXES.appSubmission, ID) };
  const controllerOf = (members: Partial<Record<keyof AppReviews, unknown>>) =>
    new AppReviewsController(
      standIn<AppReviews>({ find: answers(review), listed: answers(null), ...members }),
      changes,
      emails,
      clock,
    );

  it('lists what waits by page', async () => {
    const older = { ...review, listing: { ...listing, id: LISTED_ID } };
    const list = answers([review, older]);
    const controller = controllerOf({ list });
    const shown = await controller.list(input({ query: { status: 'waiting', limit: 1 } }));

    expect(listAppReviews.responses[200].parse(shown)).toEqual(shown);
    expect(shown.data).toMatchObject([{ id: params.submissionId, partner: partnerBody }]);
    const { nextCursor: cursor } = shown.page;
    await controller.list(input({ query: { status: 'waiting', limit: 1, cursor } }));
    expect(list).toHaveBeenLastCalledWith('waiting', { at: AT, id: ID }, 2);
  });

  it('shows the listing that would be replaced, and not the same one twice', async () => {
    const listed = { ...listing, id: LISTED_ID, status: 'accepted' as const, decidedAt: AT };
    const shown = await controllerOf({ listed: answers(listed) }).get(input({ params }));
    // The contract gives the text, the permissions and the extensions of the listing, to compare
    // with.
    const { extensions, permissions, tagline } = listing;
    const { listed: before } = getAppReview.responses[200].parse(shown);
    expect(before).toMatchObject({ tagline, permissions, extensions });

    const itself = await controllerOf({ listed: answers(listing) }).get(input({ params }));
    expect(itself.listed).toBeNull();
    expect((await controllerOf({}).get(input({ params }))).listed).toBeNull();
  });

  it('is taken by somebody, which the partner is not told', async () => {
    const take = answers(true);
    const taken = await controllerOf({ take }).take(input({ params }), STAFF);

    expect(takeAppReview.responses[200].parse(taken)).toEqual(taken);
    expect(take).toHaveBeenCalledWith(expect.anything(), ID, STAFF.userId, AT);
    expect(entries).toEqual([
      { action: takeAppReview.audit, resourceId: ID, summary: { name: 'Loyalty' } },
    ]);
    expect(told).toEqual([]);
  });

  it('is decided, recorded for the partner too, and told', async () => {
    const decide = answers(true);
    const body = { outcome: 'returned', note: 'The privacy page is missing.' };
    const decided = await controllerOf({ decide }).decide(input({ params, body }), STAFF);

    expect(decideAppReview.responses[200].parse(decided)).toEqual(decided);
    const decision = { ...body, staffId: STAFF.userId, now: AT };
    expect(decide).toHaveBeenCalledWith(expect.anything(), review, decision);
    expect(entries).toEqual([
      {
        action: decideAppReview.audit,
        resourceId: ID,
        summary: { name: 'Loyalty', outcome: 'returned' },
        organizationId: ORGANIZATION,
      },
    ]);
    expect(told).toEqual([{ kind: 'app', submissionId: ID }]);
  });

  it('takes a listing down, and says whether the app was stopped', async () => {
    const body = { note: 'It sold customer data.', stop: true };
    const takeDown = answers(true);
    const down = await controllerOf({ takeDown }).takeDown(input({ params, body }), STAFF);

    expect(takeDownApp.responses[200].parse(down)).toEqual(down);
    expect(takeDown).toHaveBeenCalledWith(expect.anything(), review, { ...body, now: AT });
    expect(entries).toMatchObject([{ summary: { name: 'Loyalty', stopped: true } }]);
    expect(told).toHaveLength(1);
  });

  it('records and tells nothing when somebody else was first, or there is no such app', async () => {
    const late = controllerOf({
      take: answers(false),
      decide: answers(false),
      takeDown: answers(false),
    });
    const body = { outcome: 'accepted', note: 'Fine.', stop: false };
    for (const asked of [
      late.take(input({ params }), STAFF),
      late.decide(input({ params, body }), STAFF),
      late.takeDown(input({ params, body }), STAFF),
    ]) {
      await expect(asked).rejects.toMatchObject({ error: { code: 'conflict' } });
    }
    const gone = controllerOf({ find: answers(null) });
    await expect(gone.decide(input({ params, body }), STAFF)).rejects.toMatchObject({
      error: { code: 'not_found' },
    });
    expect([entries, told]).toEqual([[], []]);
  });
});

describe('the review of themes', () => {
  const review: ReviewRecord = {
    id: ID,
    organizationId: ORGANIZATION,
    slug: 'aurora',
    name: 'Aurora',
    version: '1.0.0',
    status: 'waiting',
    note: null,
    createdAt: AT,
    decidedAt: null,
    partner,
    assignedTo: null,
  };
  const params = { submissionId: encodeTypeId(ID_PREFIXES.themeSubmission, ID) };
  const controllerOf = (members: Partial<Record<keyof ThemeReviews, unknown>>) =>
    new ThemeReviewsController(
      standIn<ThemeReviews>({ find: answers(review), ...members }),
      changes,
      emails,
      clock,
    );

  it('lists what waits by page', async () => {
    const list = answers([review, { ...review, id: LISTED_ID }]);
    const controller = controllerOf({ list });
    const shown = await controller.list(input({ query: { status: 'waiting', limit: 1 } }));

    expect(listThemeReviews.responses[200].parse(shown)).toEqual(shown);
    expect(shown.data).toMatchObject([{ slug: 'aurora', partner: partnerBody }]);
    const { nextCursor: cursor } = shown.page;
    await controller.list(input({ query: { status: 'waiting', limit: 1, cursor } }));
    expect(list).toHaveBeenLastCalledWith('waiting', { at: AT, id: ID }, 2);
  });

  it('shows the files, and what is gone since the version before', async () => {
    const files = {
      previousVersion: '0.9.0',
      files: [{ path: 'src/theme.tsx', text: 'export {};', change: 'changed' }],
      removedFiles: ['src/old.ts'],
    };
    const shown = await controllerOf({ files: answers(files) }).get(input({ params }));

    expect(getThemeReview.responses[200].parse(shown)).toEqual(shown);
    expect(shown).toMatchObject(files);
  });

  it('is taken, then decided, and the partner is told of the decision alone', async () => {
    const controller = controllerOf({ take: answers(true), decide: answers(true) });
    const taken = await controller.take(input({ params }), STAFF);
    expect(takeThemeReview.responses[200].parse(taken)).toEqual(taken);
    expect(told).toEqual([]);

    const body = { outcome: 'accepted', note: 'Well made.' };
    const decided = await controller.decide(input({ params, body }), STAFF);
    expect(decideThemeReview.responses[200].parse(decided)).toEqual(decided);
    const summary = { name: 'Aurora', version: '1.0.0' };
    expect(entries).toEqual([
      { action: takeThemeReview.audit, resourceId: ID, summary },
      {
        action: decideThemeReview.audit,
        resourceId: ID,
        summary: { ...summary, outcome: 'accepted' },
        organizationId: ORGANIZATION,
      },
    ]);
    expect(told).toEqual([{ kind: 'theme', submissionId: ID }]);
  });

  it('records and tells nothing when it was decided before, or is not there', async () => {
    const body = { outcome: 'accepted', note: 'Fine.' };
    const late = controllerOf({ decide: answers(false) });
    await expect(late.decide(input({ params, body }), STAFF)).rejects.toMatchObject({
      error: { code: 'conflict' },
    });
    const gone = controllerOf({ find: answers(null) });
    await expect(gone.get(input({ params }))).rejects.toMatchObject({
      error: { code: 'not_found' },
    });
    expect([entries, told]).toEqual([[], []]);
  });
});
