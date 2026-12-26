// The complete looks a theme offers (THM-004; P5.5.2), each as a button with its colors. Choosing
// one sets every setting of the look and keeps the store's logo, links and own CSS.
import type { ManifestSettings } from '@sb/contracts';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { effectiveValues, labelOf, type SettingValues } from './settings-values.ts';

/** As many colors of a look as its button shows. */
const SWATCHES = 5;

export function StylePresets({
  theme,
  messages,
  onApply,
}: {
  readonly theme: ManifestSettings;
  readonly messages: SettingValues;
  readonly onApply: (settings: SettingValues) => void;
}): JSX.Element | null {
  const t = useTranslations('admin.themes');
  const labelId = useId();
  if (theme.stylePresets.length === 0) return null;
  const colors = Object.entries(theme.settings)
    .filter(([, { kind }]) => kind === 'color')
    .slice(0, SWATCHES);
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1.5">
      <p id={labelId} className="text-sm font-medium">
        {t('stylePreset')}
      </p>
      <div className="flex flex-wrap gap-2">
        {theme.stylePresets.map((preset) => {
          const look = effectiveValues(theme.settings, preset.settings);
          return (
            <button
              key={preset.name}
              type="button"
              className="flex min-h-11 cursor-pointer flex-col items-start gap-1 rounded-md border border-border-strong bg-surface-raised px-3 py-2 text-sm hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              onClick={() => {
                onApply(preset.settings);
              }}
            >
              {labelOf(messages, preset.name)}
              <span aria-hidden className="flex gap-1">
                {colors.map(([key]) => (
                  <span
                    key={key}
                    className="size-4 rounded-full border border-border-strong"
                    style={{ backgroundColor: String(look[key]) }}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-sm text-fg-muted">{t('stylePresetHint')}</p>
    </div>
  );
}
