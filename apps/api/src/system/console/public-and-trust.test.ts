// The controllers of announcements, of the site's figures, of reports and of the abuse queue, without
// a database (P7.4.4, P7.8.3, P7.9.2, P7.9.5): what they refuse, what they record, and what they
// answer. What the database makes of it is in console.int.test.ts.
import { listAbuseReports, listAnnouncements, publishAnnouncement } from '@sb/contracts';
import {
  createUuidV7Generator,
  encodeTypeId,
  ID_PREFIXES,
  manualClock,
  ok,
  type Uuid,
} from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApiEnv } from '../../env.ts';
import type { ConsoleIdentity } from '../../modules/identity/index.ts';
import type { StaffStoreActions } from '../../modules/tenancy/index.ts';
import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { orProblem } from '../../runtime/http/problem-filter.ts';
import type { RateLimiter } from '../../runtime/http/rate-limit.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import type { AnnouncementRecord, Announcements, NewAnnouncement } from '../announcements.ts';
import type { FunnelCounter } from '../funnel.ts';
import type { AbuseReports, ReportRecord } from './abuse-reports.ts';
import { AnnouncementsController } from './announcements.controller.ts';
import type { ConsoleChanges, ConsoleEntry } from './console-changes.ts';
import type { ConsoleDirectory } from './console-directory.ts';
import type { Oversight } from './oversight.ts';
import { ReportAbuseController } from './report-abuse.controller.ts';
import { SiteController } from './site.controller.ts';
import { ConsoleTrustController } from './trust.controller.ts';

const NOW = '2026-12-27T10:00:00.000Z';
const clock = manualClock(NOW);
const ids = createUuidV7Generator({ clock });
const STORE = '01938c1a-7b00-7000-8000-00000000000a' as Uuid;
const ADMIN: StaffContext = { userId: ids.next(), email: 'ada@example.com', role: 'admin' };
const TRUST: StaffContext = { ...ADMIN, role: 'trust_safety' };
const reason = 'Sells what it does not have';

/** Only what a test calls; anything else would fail as not a function. */
const standIn = <T>(members: Partial<Record<keyof T, unknown>>): T => members as T;
/** The part of a route's input that a handler reads, as the interceptor has checked it. */
const asked = <T>(input: Partial<NoInfer<T>>): T => input as T;

const entries: ConsoleEntry[] = [];
const transaction = standIn<ControlTransaction>({});
const changes = standIn<ConsoleChanges>({
  onPlatform: async (_staff: unknown, work: Parameters<ConsoleChanges['onPlatform']>[1]) => {
    const { entry, value } = orProblem(await work(transaction));
    if (entry !== null) entries.push(entry);
    return value;
  },
  inStore: async (
    _staff: unknown,
    _storeId: unknown,
    entry: ConsoleEntry,
    work: Parameters<ConsoleChanges['inStore']>[3],
  ) => {
    const value = orProblem(await work(transaction));
    entries.push(entry);
    return value;
  },
  record: (_tx: unknown, _staff: unknown, entry: ConsoleEntry) => {
    entries.push(entry);
    return Promise.resolve();
  },
});

/** Allows `tokens` requests, whatever they are counted under. */
function limiterOf(tokens: number): RateLimiter & { readonly keys: string[] } {
  const keys: string[] = [];
  return {
    keys,
    take: (key) => {
      keys.push(key);
      const allowed = keys.length <= tokens;
      return Promise.resolve({
        allowed,
        limit: tokens,
        remaining: 0,
        resetSeconds: 60,
        retryAfterSeconds: 60,
      });
    },
  };
}

beforeEach(() => {
  entries.length = 0;
});

describe('announcements (P7.9.5)', () => {
  let kept: AnnouncementRecord[];
  let controller: AnnouncementsController;
  const texts = {
    en: { title: 'Maintenance', body: 'On Friday.' },
    fa: { title: 'نگهداری', body: 'روز جمعه.' },
  };

  beforeEach(() => {
    kept = [];
    controller = new AnnouncementsController(
      standIn<Announcements>({
        current: () => Promise.resolve(kept),
        list: () => Promise.resolve(kept),
        find: (id: Uuid) => Promise.resolve(kept.find((one) => one.id === id) ?? null),
        publish: (_tx: unknown, announcement: NewAnnouncement) => {
          kept.push(announcement);
          return Promise.resolve();
        },
        end: (_tx: unknown, id: Uuid, now: Date) => {
          const one = kept.find((announcement) => announcement.id === id);
          if (one?.endsAt !== null) return Promise.resolve(false);
          kept = [{ ...one, endsAt: now }];
          return Promise.resolve(true);
        },
      }),
      changes,
      ids,
      clock,
    );
  });

  const publish = (change: { startsAt?: string | null; endsAt?: string | null } = {}) =>
    controller.publish(
      asked({ body: { tone: 'info', texts, url: null, startsAt: null, endsAt: null, ...change } }),
      ADMIN,
    );

  it('begins now unless told otherwise, and is read in one’s own language', async () => {
    const published = await publish();

    expect(published).toMatchObject({ startsAt: NOW, endsAt: null });
    expect(publishAnnouncement.responses[201].safeParse(published).success).toBe(true);
    expect(entries).toMatchObject([
      { action: 'announcement.published', summary: { tone: 'info', title: 'Maintenance' } },
    ]);
    const read = await controller.current(asked({ query: { locale: 'fa' } }));
    expect(listAnnouncements.responses[200].safeParse(read).success).toBe(true);
    expect(read.data).toMatchObject([{ locale: 'fa', title: 'نگهداری' }]);
    expect((await controller.list()).data).toHaveLength(1);
  });

  it.each([
    [
      'before it begins',
      { startsAt: '2027-01-02T00:00:00.000Z', endsAt: '2027-01-01T00:00:00.000Z' },
    ],
    ['in the past', { startsAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-01-02T00:00:00.000Z' }],
  ])('cannot end %s', async (_when, change) => {
    await expect(publish(change)).rejects.toMatchObject({ error: { code: 'validation_error' } });
    expect(kept).toEqual([]);
  });

  it('ends once', async () => {
    const { id: announcementId } = await publish();
    const end = () => controller.end(asked({ params: { announcementId } }), ADMIN);

    expect(await end()).toMatchObject({ endsAt: NOW });
    await expect(end()).rejects.toMatchObject({ error: { code: 'conflict' } });
    expect(entries.map(({ action }) => action)).toEqual([
      'announcement.published',
      'announcement.ended',
    ]);
  });

  it('is not found under another id', async () => {
    const announcementId = encodeTypeId(ID_PREFIXES.announcement, ids.next());
    await expect(
      controller.end(asked({ params: { announcementId } }), ADMIN),
    ).rejects.toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('what anybody may send (P7.8.3, P7.9.2)', () => {
  it('counts a step of the funnel without an address, and not without end', async () => {
    const count = vi.fn(() => Promise.resolve());
    const limiter = limiterOf(1);
    const site = new SiteController(standIn<FunnelCounter>({ count }), limiter, clock);
    const visit = () => site.record(asked({ body: { step: 'site_visited' } }), '203.0.113.7');

    await visit();
    await expect(visit()).rejects.toMatchObject({ error: { code: 'rate_limited' } });

    expect(count).toHaveBeenCalledExactlyOnceWith('site_visited', new Date(NOW));
    expect(limiter.keys.join()).not.toContain('203.0.113.7');
  });

  it('files a report of the public as one, and refuses a flood of them', async () => {
    const file = vi.fn(() => Promise.resolve(null));
    const controller = new ReportAbuseController(
      standIn<RuntimeDatabase>({ transaction: (work: (tx: unknown) => unknown) => work({}) }),
      standIn<AbuseReports>({ file }),
      limiterOf(2),
      ids,
      clock,
    );
    const body = { category: 'fraud', url: 'https://lamps.example', details: reason } as const;
    const report = () =>
      controller.report(asked({ body: { ...body, reporterEmail: null } }), '203.0.113.7');

    await report();
    await expect(report()).rejects.toMatchObject({ error: { code: 'rate_limited' } });

    expect(file).toHaveBeenCalledTimes(1);
    expect(file).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ source: 'public', filedBy: null }),
    );
  });
});

describe('the abuse queue and visits (PLT-003, PLT-004)', () => {
  let report: ReportRecord;
  const close = vi.fn(() => Promise.resolve(ok(undefined)));
  const suspend = vi.fn(() => Promise.resolve(ok(undefined)));
  const beginVisit = vi.fn(() =>
    Promise.resolve({
      code: 'secret-code',
      visit: { id: STORE, expiresAt: new Date('2026-12-27T10:30:00.000Z') },
    }),
  );
  const endVisit = vi.fn(() => Promise.resolve(ok({ storeId: STORE })));
  const visits = vi.fn(() => Promise.resolve([]));

  const controller = new ConsoleTrustController(
    standIn<ApiEnv>({ ADMIN_URL: 'https://admin.example/' }),
    standIn<ConsoleIdentity>({ beginVisit, endVisit }),
    standIn<ConsoleDirectory>({
      store: (id: Uuid) => Promise.resolve(id === STORE ? { id } : null),
    }),
    standIn<Oversight>({ visits }),
    changes,
    standIn<StaffStoreActions>({ close, suspend }),
    standIn<AbuseReports>({
      list: () => Promise.resolve([report]),
      find: (id: Uuid) => Promise.resolve(id === report.id ? report : null),
      file: (_tx: unknown, { id }: { id: Uuid }) => {
        report = { ...report, id };
        return Promise.resolve(STORE);
      },
      take: (_tx: unknown, id: Uuid) => Promise.resolve(id === report.id),
      resolve: () => {
        if (report.status === 'resolved') return Promise.resolve(false);
        report = { ...report, status: 'resolved', resolvedAt: new Date(NOW) };
        return Promise.resolve(true);
      },
    }),
    ids,
    clock,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    report = {
      id: ids.next(),
      store: { id: STORE, name: 'Lamps', handle: 'lamps', status: 'active' },
      category: 'fraud',
      url: 'https://lamps.example',
      details: reason,
      reporterEmail: null,
      source: 'public',
      filedBy: null,
      status: 'open',
      assignedTo: null,
      outcome: null,
      resolution: null,
      resolvedAt: null,
      createdAt: new Date(NOW),
      otherReports: 0,
    };
  });

  const reportId = () => encodeTypeId(ID_PREFIXES.abuseReport, report.id);
  const resolve = (outcome: 'closed' | 'dismissed' | 'suspended', staff = TRUST) =>
    controller.resolveReport(
      asked({ params: { reportId: reportId() }, body: { outcome, reason } }),
      staff,
    );

  it('lists, files and takes reports', async () => {
    const list = await controller.reports(asked({ query: { status: 'open', limit: 10 } }));
    expect(listAbuseReports.responses[200].safeParse(list).success).toBe(true);
    const filed = await controller.fileReport(
      asked({
        body: { category: 'fraud', url: report.url, details: reason, reporterEmail: null },
      }),
      TRUST,
    );
    await controller.takeReport(asked({ params: { reportId: filed.id } }), TRUST);
    expect((await controller.report(asked({ params: { reportId: filed.id } }))).id).toBe(filed.id);
    expect(entries.map(({ action, storeId }) => [action, storeId])).toEqual([
      ['abuse_report.filed', STORE],
      ['abuse_report.taken', undefined],
    ]);
  });

  it('suspends the store with the decision, once', async () => {
    await resolve('suspended');
    expect(suspend).toHaveBeenCalledExactlyOnceWith(STORE);
    expect(entries.map(({ action }) => action)).toEqual([
      'abuse_report.resolved',
      'store.suspended',
    ]);
    await expect(resolve('suspended')).rejects.toMatchObject({ error: { code: 'conflict' } });
    expect(suspend).toHaveBeenCalledTimes(1);
  });

  it('lets admins alone close a store', async () => {
    await expect(resolve('closed')).rejects.toMatchObject({ error: { code: 'forbidden' } });
    expect(close).not.toHaveBeenCalled();
    await resolve('closed', ADMIN);
    expect(close).toHaveBeenCalledExactlyOnceWith(STORE);
  });

  it('stops nothing for a report that is dismissed, or about no store', async () => {
    report = { ...report, store: null };
    await expect(resolve('suspended')).rejects.toMatchObject({
      error: { code: 'validation_error' },
    });
    await resolve('dismissed');
    expect(suspend).not.toHaveBeenCalled();
    expect(entries.map(({ action }) => action)).toEqual(['abuse_report.resolved']);
  });

  it('begins a visit with a record and a link, and lets support change nothing', async () => {
    const start = (elevated: boolean, staff: StaffContext, storeId = STORE) =>
      controller.startVisit(
        asked({
          body: {
            storeId: encodeTypeId(ID_PREFIXES.store, storeId),
            reason,
            minutes: 30,
            elevated,
          },
        }),
        staff,
      );
    const support: StaffContext = { ...ADMIN, role: 'support' };

    await expect(start(true, support)).rejects.toMatchObject({ error: { code: 'forbidden' } });
    await expect(start(false, support, ids.next())).rejects.toMatchObject({
      error: { code: 'not_found' },
    });
    expect(beginVisit).not.toHaveBeenCalled();
    const visit = await start(false, support);
    expect(visit.url).toBe('https://admin.example/support#secret-code');
    await controller.endVisit(asked({ params: { impersonationId: visit.id } }), support);
    expect(endVisit).toHaveBeenCalledExactlyOnceWith(STORE, support.userId);
    expect(entries.map(({ action }) => action)).toEqual([
      'impersonation.started',
      'impersonation.ended',
    ]);
    expect(JSON.stringify(entries)).not.toContain('secret-code');
  });

  it('shows support its own visits, and an admin everybody’s', async () => {
    await controller.visits(asked({ query: {} }), { ...ADMIN, role: 'support' });
    await controller.visits(asked({ query: {} }), ADMIN);
    expect(visits.mock.calls).toMatchObject([
      [{ staffUserId: ADMIN.userId, storeId: null }],
      [{ staffUserId: null, storeId: null }],
    ]);
  });
});
