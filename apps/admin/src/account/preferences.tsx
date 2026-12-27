// The language of the admin and of the emails to this person, and whether the platform helps them
// along with emails while a store is new (P7.9.2, P7.9.4). Changes hold at once.
import { languageName, SUPPORTED_LOCALES, type SupportedLocale } from '@sb/i18n';
import {
  Checkbox,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, preferencesQuery } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { useDescribeFailure } from '../errors.ts';
import { useLocaleSettings } from '../i18n/locale-provider.tsx';

export function PreferencesSection({ api }: { readonly api: AdminApi }): JSX.Element {
  const t = useTranslations('admin.accountPreferences');
  const id = useId();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const { locale, setLocale } = useLocaleSettings();
  const preferences = useQuery(preferencesQuery(api)).data;
  const change = useMutation({
    mutationFn: async (body: { locale?: SupportedLocale; tips?: boolean }) => {
      const saved = await api.updateMyPreferences({ body });
      if (body.locale !== undefined) await setLocale(body.locale);
      return saved;
    },
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      queryClient.setQueryData(['account', 'preferences'], saved);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Section title={t('title')}>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-language`}>{t('language')}</Label>
        <Select
          value={locale}
          disabled={change.isPending}
          onValueChange={(next) => {
            const chosen = SUPPORTED_LOCALES.find((each) => each === next);
            if (chosen !== undefined) change.mutate({ locale: chosen });
          }}
        >
          <SelectTrigger
            id={`${id}-language`}
            className="w-full sm:w-60"
            aria-describedby={`${id}-help`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUPPORTED_LOCALES.map((each) => (
              <SelectItem key={each} value={each} lang={each}>
                {languageName(each, each)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={`${id}-help`} className="text-sm text-fg-muted">
          {t('languageHelp')}
        </p>
      </div>
      {preferences === undefined ? null : (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${id}-tips`}
            checked={preferences.tips}
            disabled={change.isPending}
            onChange={(event) => {
              change.mutate({ tips: event.target.checked });
            }}
          />
          <Label htmlFor={`${id}-tips`}>{t('tips')}</Label>
        </div>
      )}
    </Section>
  );
}
