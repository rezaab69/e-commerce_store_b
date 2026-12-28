import { MESSAGES } from '@sb/i18n';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { analystMe, fakeApi, IDS, me, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import { ADMIN_ROUTES, type AuditLogEntry } from './api.ts';
import { messageKeyOf } from './errors.ts';

const PAGE = `/stores/${IDS.store}/settings/audit-log`;

const entry = (changes: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: 'aud_01h455vb4pex5vsknk084sn02q',
  occurredAt: '2026-12-24T10:00:00.000Z',
  actor: {
    type: 'user',
    id: IDS.user,
    apiTokenId: null,
    name: 'Ada Lovelace',
    email: 'ada@example.com',
  },
  action: 'tax_rate.updated',
  resourceId: null,
  summary: { fields: ['rate'] },
  ip: '192.0.2.1',
  userAgent: null,
  ...changes,
});

const logged = (...data: AuditLogEntry[]) =>
  fakeApi({
    listAuditLog: () => Promise.resolve({ data, page: { nextCursor: null, hasMore: false } }),
    createBulkJob: () => Promise.reject(new Error('stop here')),
  });

describe('Settings → Audit log (P7.5.5)', () => {
  it('has words for the area and the change of every audited action', () => {
    const { areas, verbs } = MESSAGES.en.admin.audit;
    const missing = ADMIN_ROUTES.flatMap((route) => {
      const action: string | undefined = 'audit' in route ? route.audit : undefined;
      if (action === undefined) return [];
      const [area = '', verb = ''] = action.split('.');
      return messageKeyOf(area) in areas && messageKeyOf(verb) in verbs ? [] : [action];
    });
    expect(missing).toEqual([]);
  });

  it('says who did what, and shows a code it has no words for', async () => {
    renderAdmin(
      PAGE,
      logged(
        entry(),
        entry({
          id: 'aud_01h455vb4pex5vsknk084sn03q',
          action: 'gadget.exploded',
          actor: { type: 'staff', id: null, apiTokenId: null, name: null, email: null },
        }),
      ),
    );
    const row = (await screen.findByText('Tax rate: changed')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Ada Lovelace')).toBeTruthy();
    expect(within(row).getByText('["rate"]')).toBeTruthy();
    const other = screen.getByText('gadget: exploded').closest('tr') as HTMLElement;
    expect(within(other).getByText('StoreBuilder')).toBeTruthy();
  });

  it('filters by person, area and the store’s days, and exports what it shows', async () => {
    const api = logged(entry());
    const { user } = renderAdmin(
      `${PAGE}?person=${IDS.user}&area=tax_rate&from=2026-12-01&to=2026-12-02`,
      api,
    );
    await screen.findByText('Tax rate: changed');
    const filters = {
      actorId: IDS.user,
      area: 'tax_rate',
      occurredFrom: '2026-11-30T23:00:00.000Z',
      occurredBefore: '2026-12-02T23:00:00.000Z',
    };
    expect(api.listAuditLog.mock.lastCall?.[0]).toMatchObject({ query: filters });
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export the audit log' });
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => {
      expect(api.createBulkJob.mock.lastCall?.[0].body).toEqual({ kind: 'audit_export', filters });
    });
  });

  it('is closed to a role without the permission', async () => {
    const analyst = analystMe();
    const permissions = storeOfMe().permissions.filter((name) => name !== 'audit:read');
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ ...analyst, stores: [storeOfMe({ permissions })] })),
    });
    renderAdmin(PAGE, api);
    await screen.findByRole('main');
    await waitFor(() => {
      expect(api.getMe).toHaveBeenCalled();
    });
    expect(screen.queryByText('Who did what')).toBeNull();
    expect(api.listAuditLog).not.toHaveBeenCalled();
  });
});
