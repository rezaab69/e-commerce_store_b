// A setting that shows custom data of the page's product or collection (CAT-010; storefront §5,
// rule 6): which of the store's fields it can show, and the way to one and back.
import { SOURCE_TYPES } from '@sb/theme-sdk/document';
import type { SettingDescriptor } from '@sb/contracts';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@sb/ui';
import { DatabaseIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { MetafieldDefinition } from '../api.ts';

const buttonClass =
  'h-7 w-fit gap-1.5 px-1.5 text-xs font-normal text-fg-muted pointer-coarse:h-11';

/** The fields that a setting of this kind can show. */
export function sourcesFor(
  { kind }: SettingDescriptor,
  fields: readonly MetafieldDefinition[],
): readonly MetafieldDefinition[] {
  const types = SOURCE_TYPES[kind] ?? [];
  return fields.filter(({ type, isVisible }) => isVisible && types.includes(type));
}

/** Offers the fields; nothing when the store has none that fit. */
export function SourceMenu({
  label,
  fields,
  onChoose,
}: {
  readonly label: string;
  readonly fields: readonly MetafieldDefinition[];
  readonly onChoose: (key: string) => void;
}): JSX.Element | null {
  const t = useTranslations('admin.themes.settingsForm.source');
  return fields.length === 0 ? null : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={buttonClass}
          aria-label={t('chooseOf', { label })}
        >
          <DatabaseIcon aria-hidden className="size-3.5" />
          {t('choose')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {fields.map(({ key, name }) => (
          <DropdownMenuItem
            key={key}
            onSelect={() => {
              onChoose(key);
            }}
          >
            {name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A setting while it shows a field: which one, and the way back to a value of its own. */
export function ConnectedSource({
  label,
  fieldKey,
  fields,
  error,
  disabled,
  onDisconnect,
}: {
  readonly label: string;
  readonly fieldKey: string;
  readonly fields: readonly MetafieldDefinition[];
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly onDisconnect: () => void;
}): JSX.Element {
  const t = useTranslations('admin.themes.settingsForm.source');
  const field = fields.find(({ key }) => key === fieldKey);
  return (
    <fieldset className="flex flex-col items-start gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <p className="flex w-full items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm">
        <DatabaseIcon aria-hidden className="size-4 shrink-0" />
        <bdi className="min-w-0 break-words">{t('shows', { field: field?.name ?? fieldKey })}</bdi>
      </p>
      {field === undefined ? <p className="text-sm text-fg-muted">{t('unknown')}</p> : null}
      {error === undefined ? null : <p className="text-sm text-danger">{error}</p>}
      {disabled ? null : (
        <Button
          type="button"
          variant="ghost"
          className={buttonClass}
          aria-label={t('disconnectOf', { label })}
          onClick={onDisconnect}
        >
          {t('disconnect')}
        </Button>
      )}
    </fieldset>
  );
}
