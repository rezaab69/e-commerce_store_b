// How every email looks (P6.6.2): a logo and a color in the place of the theme's, and the lines of
// the business under it.
import { EMAIL_FOOTER_MAX_LENGTH } from '@sb/contracts';
import { Button, FormField, Input, TextareaField } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore } from '../api.ts';
import { MediaPicker } from '../media/media-picker.tsx';
import { can } from '../shell/navigation.ts';

/** How a color is written, which is the same in every language. */
const EXAMPLE_COLOR = '#1f4ed8';

export interface BrandingValues {
  readonly logoId: string | null;
  readonly color: string;
  readonly footer: string;
}

export function BrandingFields({
  api,
  store,
  disabled,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly disabled: boolean;
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const { control, register } = useFormContext<BrandingValues>();
  return (
    <>
      <Controller
        control={control}
        name="logoId"
        render={({ field: { value, onChange } }) => (
          <LogoField
            api={api}
            store={store}
            value={value}
            onChange={onChange}
            disabled={disabled}
          />
        )}
      />
      <FormField name="color" label={t('fields.color')} description={t('branding.colorHelp')}>
        {(aria) => (
          <div className="flex items-center gap-2">
            <Controller
              control={control}
              name="color"
              render={({ field: { value, onChange } }) => (
                <input
                  type="color"
                  aria-label={t('branding.colorPicker')}
                  className="h-9 w-12 cursor-pointer rounded-md border border-border bg-surface-raised"
                  value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#1f4ed8'}
                  onChange={onChange}
                />
              )}
            />
            <Input
              {...aria}
              {...register('color', {
                setValueAs: (value: string) => value.trim(),
                validate: { invalid_format: (value) => /^(?:#[0-9a-f]{6})?$/i.test(value) },
              })}
              dir="ltr"
              className="max-w-36 font-mono"
              placeholder={EXAMPLE_COLOR}
              maxLength={7}
            />
          </div>
        )}
      </FormField>
      <TextareaField
        name="footer"
        label={t('fields.footer')}
        description={t('branding.footerHelp')}
        dir="auto"
        rows={3}
        maxLength={EMAIL_FOOTER_MAX_LENGTH}
      />
    </>
  );
}

function LogoField({
  api,
  store,
  value,
  onChange,
  disabled,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly value: string | null;
  readonly onChange: (mediaId: string | null) => void;
  readonly disabled: boolean;
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications.branding');
  const [picking, setPicking] = useState(false);
  const media = useQuery({
    queryKey: ['stores', store.id, 'media', value],
    queryFn: ({ signal }) =>
      api.getMedia({ params: { storeId: store.id, mediaId: value ?? '' } }, { signal }),
    enabled: value !== null && can(store, 'media:read'),
  });
  const image = value === null ? undefined : media.data?.image;
  return (
    <div role="group" aria-label={t('logo')} className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">{t('logo')}</p>
      <div className="flex flex-wrap items-center gap-3">
        {image === null || image === undefined ? null : (
          <img
            src={image.thumbnailUrl}
            alt=""
            className="max-h-16 max-w-40 rounded-md border border-border object-contain"
          />
        )}
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          onClick={() => {
            setPicking(true);
          }}
        >
          {value === null ? t('chooseLogo') : t('replaceLogo')}
        </Button>
        {value === null ? null : (
          <Button
            type="button"
            variant="danger-ghost"
            disabled={disabled}
            onClick={() => {
              onChange(null);
            }}
          >
            {t('removeLogo')}
          </Button>
        )}
      </div>
      <p className="text-sm text-fg-muted">{t('logoHelp')}</p>
      <MediaPicker
        api={api}
        storeId={store.id}
        open={picking}
        onOpenChange={setPicking}
        multiple={false}
        title={t('chooseLogo')}
        confirmLabel={() => t('useLogo')}
        initialSelected={value === null ? [] : [value]}
        canUpload={can(store, 'media:write')}
        onConfirm={([mediaId]) => {
          setPicking(false);
          if (mediaId !== undefined) onChange(mediaId);
        }}
      />
    </div>
  );
}
