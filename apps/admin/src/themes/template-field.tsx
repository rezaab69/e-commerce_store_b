// Which template shows a product, collection, page, blog or article (THM-010; P5.6.3): the usual one, or
// an alternate that the published theme has. Alternates are made in the theme editor.
import { SelectField } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, themesQuery, themeTemplatesQuery } from '../api.ts';
import { can } from '../shell/navigation.ts';

/** `usual`, or `=<name>` of an alternate: a select has no empty value, and a name may be `usual`. */
export type TemplateChoice = 'usual' | `=${string}`;

export function templateChoiceOf(suffix: string | null): TemplateChoice {
  return suffix === null ? 'usual' : `=${suffix}`;
}

export function suffixOf(choice: TemplateChoice): string | null {
  return choice === 'usual' ? null : choice.slice(1);
}

export function TemplateField({
  api,
  store,
  type,
  name,
  current,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly type: 'product' | 'collection' | 'page' | 'blog' | 'article';
  /** The name of the form's field. */
  readonly name: string;
  /** What is stored: kept as a choice when the theme lacks it. */
  readonly current: string | null;
}): JSX.Element {
  const t = useTranslations('admin.templateField');
  const readable = can(store, 'themes:read');
  const themes = useQuery({ ...themesQuery(api, store.id), enabled: readable });
  const published = themes.data?.data.find(({ role }) => role === 'published');
  const templates = useQuery({
    ...themeTemplatesQuery(api, store.id, published?.id ?? ''),
    enabled: published !== undefined,
  });
  const names = (templates.data?.data ?? []).flatMap(({ key }) =>
    key.startsWith(`${type}.`) ? [key.slice(type.length + 1)] : [],
  );
  const missing = current !== null && !names.includes(current) ? [current] : [];
  return (
    <SelectField
      name={name}
      label={t('label')}
      description={names.length === 0 ? t('noneHelp') : t('help')}
      options={[
        { value: 'usual', label: t('usual') },
        ...names.map((suffix) => ({ value: `=${suffix}`, label: suffix })),
        ...missing.map((suffix) => ({
          value: `=${suffix}`,
          label: templates.data === undefined ? suffix : t('missing', { name: suffix }),
        })),
      ]}
    />
  );
}
