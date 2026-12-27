// What the platform tells everybody who runs a store (P7.9.5; PLT-008), above every page. Each
// can be put away, which this browser remembers; a page still opens when they cannot be read.
import { Banner, Button } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, announcementsQuery } from '../api.ts';

const KEY = 'sb.admin.announcements.closed';
/** Announcements end; what was put away long ago need not be remembered. */
const REMEMBERED = 20;

function closedBefore(): readonly string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function AnnouncementBar({ api }: { readonly api: AdminApi }): JSX.Element | null {
  const t = useTranslations('admin.announcements');
  const announcements = useQuery(announcementsQuery(api, useLocale())).data?.data ?? [];
  const [closed, setClosed] = useState(closedBefore);
  const shown = announcements.filter(({ id }) => !closed.includes(id));
  if (shown.length === 0) return null;
  const close = (id: string) => {
    const next = [...closed, id].slice(-REMEMBERED);
    setClosed(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage may be disabled: it comes back with the next visit.
    }
  };
  return (
    <section aria-label={t('label')} className="flex flex-col gap-2 px-4 pt-4 md:px-6">
      {shown.map(({ body, id, locale, title, tone, url }) => (
        <Banner
          key={id}
          tone={tone}
          title={<span lang={locale}>{title}</span>}
          description={
            <span lang={locale} dir="auto">
              {body}
            </span>
          }
          action={
            <div className="flex flex-wrap gap-2">
              {url === null ? null : (
                <Button asChild size="sm" variant="secondary">
                  <a href={url} target="_blank" rel="noreferrer">
                    {t('more')}
                  </a>
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('closeOne', { title })}
                onClick={() => {
                  close(id);
                }}
              >
                {t('close')}
              </Button>
            </div>
          }
        />
      ))}
    </section>
  );
}
