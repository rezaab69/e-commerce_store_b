// Who else has the theme open in the editor (storefront §12.5; P5.4.6). Asking says that this
// editor is open too. It is a hint only: versions keep one's changes from overwriting another's.
import { useQuery } from '@tanstack/react-query';
import { UsersIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, themePresenceQuery } from '../api.ts';

export function PresenceNotice({
  api,
  storeId,
  themeId,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly themeId: string;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const locale = useLocale();
  const { data } = useQuery(themePresenceQuery(api, storeId, themeId));
  const names = data?.others.map(({ name }) => name) ?? [];
  return (
    <div role="status">
      {names.length === 0 ? null : (
        <p className="flex items-center gap-2 border-b border-border bg-surface-sunken px-3 py-2 text-sm">
          <UsersIcon aria-hidden className="size-4 shrink-0" />
          {t('others', {
            count: names.length,
            names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(names),
          })}
        </p>
      )}
    </div>
  );
}
