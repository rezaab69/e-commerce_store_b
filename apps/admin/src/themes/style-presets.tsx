// The complete looks a theme offers (THM-004; P5.5.2), each as a button with its colors. Choosing
// one sets every setting of the look and keeps the store's logo, links and own CSS.
import type { ManifestSettings } from '@sb/contracts';
import { withStylePreset } from '@sb/theme-sdk/document';
import { cn } from '@sb/ui';
import { CheckIcon } from 'lucide-react';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { effectiveValues, labelOf, type SettingValues, storedValues } from './settings-values.ts';

/** As many colors of a look as its button shows. */
const SWATCHES = 5;

export function StylePresets({
  theme,
  messages,
  values,
  onApply,
}: {
  readonly theme: ManifestSettings;
  readonly messages: SettingValues;
  /** The settings as they are in the form, to mark the look they make. */
  readonly values: SettingValues;
  readonly onApply: (settings: SettingValues) => void;
}): JSX.Element | null {
  const t = useTranslations('admin.themes');
  const labelId = useId();
  if (theme.stylePresets.length === 0) return null;
  const colors = Object.entries(theme.settings)
    .filter(([, { kind }]) => kind === 'color')
    .slice(0, SWATCHES);
  // A look is in use while choosing it again would change nothing; the first of two alike is marked.
  const now = JSON.stringify(storedValues(theme.settings, values));
  const current = theme.stylePresets.find(
    (preset) =>
      JSON.stringify(
        storedValues(
          theme.settings,
          effectiveValues(
            theme.settings,
            withStylePreset(theme.settings, storedValues(theme.settings, values), preset.settings),
          ),
        ),
      ) === now,
  );
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6"
    >
      <p id={labelId} className="text-base font-semibold">
        {t('stylePreset')}
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
        {theme.stylePresets.map((preset) => {
          const look = effectiveValues(theme.settings, preset.settings);
          const chosen = preset === current;
          return (
            <button
              key={preset.name}
              type="button"
              aria-pressed={chosen}
              className={cn(
                'relative flex cursor-pointer flex-col gap-2 rounded-lg border bg-surface-raised p-2 text-start text-sm font-medium transition-colors duration-(--sb-duration-fast) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                chosen
                  ? 'border-accent ring-2 ring-accent'
                  : 'border-border-strong hover:border-fg-muted',
              )}
              onClick={() => {
                onApply(preset.settings);
              }}
            >
              <span
                aria-hidden
                className="flex h-16 w-full overflow-hidden rounded-md border border-border"
              >
                {colors.map(([key], index) => (
                  <span
                    key={key}
                    className={index === 0 ? 'flex-2' : 'flex-1'}
                    style={{ backgroundColor: String(look[key]) }}
                  />
                ))}
              </span>
              <span className="flex min-h-6 items-center justify-between gap-2 px-1">
                {labelOf(messages, preset.name)}
                {chosen ? (
                  <CheckIcon
                    aria-hidden
                    className="size-5 shrink-0 rounded-full bg-accent p-0.5 text-on-accent"
                  />
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-sm text-fg-muted">{t('stylePresetHint')}</p>
    </div>
  );
}
