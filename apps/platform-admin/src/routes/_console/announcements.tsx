import { ANNOUNCEMENT_TONES, endAnnouncement, publishAnnouncement } from '@sb/contracts';
import { systemClock } from '@sb/core';
import { Badge, PageHeader, SelectField, TextareaField, TextField } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { Answer } from '../../api.ts';
import { ActionDialog } from '../../components/action-dialog.tsx';
import { Moment } from '../../components/facts.tsx';
import { Rows } from '../../components/rows.tsx';
import { mayCall, useSession } from '../../session.ts';

type Announcement = Answer<'listConsoleAnnouncements'>['data'][number];

export const Route = createFileRoute('/_console/announcements')({ component: AnnouncementsPage });

const required = z.string().trim().min(1);
/** `2026-12-27T09:00`, which the form asks for in UTC. */
const moment = z
  .string()
  .trim()
  .regex(/^(?:|\d{4}-\d{2}-\d{2}T\d{2}:\d{2})$/)
  .transform((value) => (value === '' ? null : `${value}:00.000Z`));

const AnnouncementForm = z
  .object({
    tone: z.enum(ANNOUNCEMENT_TONES),
    titleEn: required.max(120),
    bodyEn: required.max(500),
    titleFa: z.string().trim().max(120),
    bodyFa: z.string().trim().max(500),
    url: z
      .string()
      .trim()
      .transform((value) => (value === '' ? null : value))
      .pipe(z.url({ protocol: /^https$/ }).nullable()),
    startsAt: moment,
    endsAt: moment,
  })
  .refine(({ bodyFa, titleFa }) => (bodyFa === '') === (titleFa === ''), { path: ['bodyFa'] })
  .transform(({ bodyEn, bodyFa, endsAt, startsAt, titleEn, titleFa, tone, url }) => ({
    tone,
    url,
    startsAt,
    endsAt,
    texts: {
      en: { title: titleEn, body: bodyEn },
      fa: titleFa === '' ? null : { title: titleFa, body: bodyFa },
    },
  }));

function AnnouncementsPage(): JSX.Element {
  const t = useTranslations('announcements');
  const { api } = Route.useRouteContext();
  const session = useSession();
  const { data } = useSuspenseQuery({
    queryKey: ['announcements'],
    queryFn: () => api.listConsoleAnnouncements(),
  });
  const now = systemClock.now().toISOString();
  const state = ({ endsAt, startsAt }: Announcement) =>
    endsAt !== null && endsAt <= now ? 'ended' : startsAt > now ? 'planned' : 'shown';
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={mayCall(session.role, publishAnnouncement) ? <Publish /> : null}
      />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ id }) => id}
        columns={[
          {
            name: t('what'),
            cell: ({ texts }) => (
              <span className="flex flex-col gap-1">
                <strong>{texts.en.title}</strong>
                <span>{texts.en.body}</span>
                {texts.fa === null ? null : (
                  <span lang="fa" dir="rtl">
                    {texts.fa.title}
                  </span>
                )}
              </span>
            ),
          },
          { name: t('tone'), cell: ({ tone }) => t(`tones.${tone}`) },
          {
            name: t('state'),
            cell: (row) => (
              <Badge tone={state(row) === 'shown' ? 'success' : 'neutral'}>
                {t(`states.${state(row)}`)}
              </Badge>
            ),
          },
          { name: t('starts'), cell: ({ startsAt }) => <Moment at={startsAt} /> },
          {
            name: t('ends'),
            cell: ({ endsAt }) => (endsAt === null ? t('open') : <Moment at={endsAt} />),
          },
          { name: t('by'), cell: ({ createdBy }) => createdBy ?? '' },
          {
            name: t('change'),
            cell: (row) =>
              state(row) === 'ended' || !mayCall(session.role, endAnnouncement) ? null : (
                <ActionDialog
                  label={t('end')}
                  title={t('endTitle')}
                  description={t('endHelp')}
                  tone="danger"
                  schema={z.object({})}
                  defaults={{}}
                  run={() => api.endAnnouncement({ params: { announcementId: row.id } })}
                />
              ),
          },
        ]}
      />
    </>
  );
}

function Publish(): JSX.Element {
  const t = useTranslations('announcements');
  const { api } = Route.useRouteContext();
  return (
    <ActionDialog
      label={t('publish')}
      title={t('publish')}
      description={t('publishHelp')}
      variant="primary"
      schema={AnnouncementForm}
      defaults={{
        tone: 'info',
        titleEn: '',
        bodyEn: '',
        titleFa: '',
        bodyFa: '',
        url: '',
        startsAt: '',
        endsAt: '',
      }}
      run={(body) => api.publishAnnouncement({ body })}
    >
      <SelectField
        name="tone"
        label={t('tone')}
        options={ANNOUNCEMENT_TONES.map((tone) => ({ value: tone, label: t(`tones.${tone}`) }))}
      />
      <TextField name="titleEn" label={t('titleEn')} maxLength={120} required />
      <TextareaField name="bodyEn" label={t('bodyEn')} rows={2} maxLength={500} required />
      <TextField name="titleFa" label={t('titleFa')} maxLength={120} dir="rtl" lang="fa" />
      <TextareaField
        name="bodyFa"
        label={t('bodyFa')}
        rows={2}
        maxLength={500}
        dir="rtl"
        lang="fa"
      />
      <TextField name="url" type="url" label={t('url')} description={t('urlHelp')} />
      <TextField
        name="startsAt"
        type="datetime-local"
        label={t('starts')}
        description={t('startsHelp')}
      />
      <TextField
        name="endsAt"
        type="datetime-local"
        label={t('ends')}
        description={t('endsHelp')}
      />
    </ActionDialog>
  );
}
