import { ConsoleReason } from '@sb/contracts';
import { PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { ActionDialog } from '../../components/action-dialog.tsx';
import { Moment, Panel, State } from '../../components/facts.tsx';
import { Rows } from '../../components/rows.tsx';

export const Route = createFileRoute('/_console/themes')({ component: ThemesPage });

const Reasoned = z.object({ reason: ConsoleReason });
const NO_REASON = { reason: '' };

function ThemesPage(): JSX.Element {
  const t = useTranslations('themes');
  const { api } = Route.useRouteContext();
  const { data } = useSuspenseQuery({
    queryKey: ['themes'],
    queryFn: () => api.listConsoleThemes(),
  });
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {data.data.map((theme) => {
        const isRetired = theme.status === 'retired';
        return (
          <Panel
            key={theme.id}
            title={t('byAuthor', { name: theme.name, author: theme.author })}
            actions={
              <>
                <State value={theme.status} />
                <ActionDialog
                  label={t(isRetired ? 'offer' : 'retire')}
                  title={t(isRetired ? 'offerTitle' : 'retireTitle', { name: theme.name })}
                  description={t(isRetired ? 'offerHelp' : 'retireHelp')}
                  schema={Reasoned}
                  defaults={NO_REASON}
                  reasoned
                  run={({ reason }) =>
                    api.setThemeStatus({
                      params: { themeId: theme.id },
                      body: { reason, status: isRetired ? 'available' : 'retired' },
                    })
                  }
                />
              </>
            }
          >
            <Rows
              caption={t('versionsOf', { name: theme.name })}
              empty={t('noVersions')}
              rows={theme.versions}
              rowKey={({ version }) => version}
              columns={[
                { name: t('version'), cell: ({ version }) => version },
                { name: t('status'), cell: ({ status }) => <State value={status} /> },
                { name: t('released'), cell: ({ releasedAt }) => <Moment at={releasedAt} /> },
                {
                  name: t('change'),
                  cell: ({ status, version }) => {
                    const isWithdrawn = status === 'withdrawn';
                    return (
                      <ActionDialog
                        label={t(isWithdrawn ? 'release' : 'withdraw')}
                        title={t(isWithdrawn ? 'releaseTitle' : 'withdrawTitle', {
                          name: theme.name,
                          version,
                        })}
                        description={t(isWithdrawn ? 'releaseHelp' : 'withdrawHelp')}
                        schema={Reasoned}
                        defaults={NO_REASON}
                        reasoned
                        run={({ reason }) =>
                          api.setThemeVersionStatus({
                            params: { themeId: theme.id, version },
                            body: { reason, status: isWithdrawn ? 'released' : 'withdrawn' },
                          })
                        }
                      />
                    );
                  },
                },
              ]}
            />
          </Panel>
        );
      })}
    </>
  );
}
