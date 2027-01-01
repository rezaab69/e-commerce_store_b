// What apps add to the pages of a store (P8.6.1, P8.6.2; ADR-030): said before somebody agrees,
// switched on in Settings → Apps, and declared by whoever makes the app.
import {
  APP_EXTENSION_CONSENTS,
  APP_EXTENSION_HANDLE_MAX,
  APP_EXTENSION_KINDS,
  APP_EXTENSIONS_MAX,
  APP_NAME_MAX,
  type AppExtension,
} from '@sb/contracts';
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type JSX, type ReactNode, useId } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type AppInstallation, appInstallationsQuery } from '../api.ts';
import { useDescribeFailure } from '../errors.ts';

/** In words; nothing for an app that adds nothing. */
export function ExtensionList({
  extensions,
}: {
  readonly extensions: readonly AppExtension[];
}): JSX.Element | null {
  const t = useTranslations('admin.apps.extensions');
  if (extensions.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-medium">{t('adds')}</p>
      <ul className="flex flex-col gap-1">
        {extensions.map((extension) => (
          <li key={extension.handle}>
            <span className="font-medium">{extension.name}</span>{' '}
            <span className="text-fg-muted">{t(`about.${extension.kind}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What an installed app adds: its blocks, and a switch for each of the others. */
export function ExtensionSwitches({
  api,
  storeId,
  app,
  canManage,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly app: AppInstallation;
  readonly canManage: boolean;
}): JSX.Element | null {
  const t = useTranslations('admin.apps.extensions');
  const id = useId();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const save = useMutation({
    mutationFn: (active: string[]) =>
      api.updateAppExtensions({
        params: { storeId, appInstallationId: app.id },
        body: { active },
      }),
    meta: { failures: 'local' },
    onSuccess: () => {
      toast({ title: t('saved'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: appInstallationsQuery(api, storeId).queryKey }),
  });
  if (app.extensions.length === 0) return null;
  const blocks = app.extensions.filter(({ kind }) => kind === 'block');
  const others = app.extensions.filter(({ kind }) => kind !== 'block');
  const active = others.flatMap(({ handle, isActive }) => (isActive ? [handle] : []));
  return (
    <fieldset className="flex flex-col gap-2 text-sm" disabled={!canManage || save.isPending}>
      <legend className="mb-1 font-medium">{t('onStore')}</legend>
      {others.map(({ consent, handle, isActive, kind, name }) => (
        <div key={handle} className="flex items-start gap-2">
          <Checkbox
            id={`${id}-${handle}`}
            checked={isActive}
            aria-describedby={`${id}-${handle}-help`}
            onChange={({ target: { checked } }) => {
              save.mutate(checked ? [...active, handle] : active.filter((one) => one !== handle));
            }}
          />
          <div className="flex flex-col">
            <Label htmlFor={`${id}-${handle}`} className="font-normal">
              {name}
            </Label>
            <span id={`${id}-${handle}-help`} className="text-fg-muted">
              {t(`about.${kind}`)} {consent === 'none' ? null : t(`needs.${consent}`)}
            </span>
          </div>
        </div>
      ))}
      {blocks.length === 0 ? null : (
        <p className="text-fg-muted">
          {t('blocks', { names: blocks.map(({ name }) => name).join(', ') })}
        </p>
      )}
    </fieldset>
  );
}

const HANDLE_EXAMPLE = 'size-guide';
const NEW: AppExtension = { kind: 'block', handle: '', name: '', url: '', consent: 'none' };

/** The kind decides what consent there can be. */
const consentFor = (kind: AppExtension['kind'], consent: AppExtension['consent']) =>
  kind === 'block' ? 'none' : kind === 'pixel' && consent === 'none' ? 'analytics' : consent;

/** Whether every one of them says all that it has to. */
export const areComplete = (extensions: readonly AppExtension[]): boolean =>
  extensions.every(({ handle, name, url }) => [handle, name, url].every((text) => text !== ''));

export function ExtensionsField({
  value,
  onChange,
}: {
  readonly value: readonly AppExtension[];
  readonly onChange: (value: readonly AppExtension[]) => void;
}): JSX.Element {
  const t = useTranslations('admin.apps.extensions');
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-3" aria-describedby={`${id}-help`}>
      <legend className="mb-1 text-sm font-medium">{t('title')}</legend>
      <p id={`${id}-help`} className="text-sm text-fg-muted">
        {t('help')}
      </p>
      {value.map((extension, index) => (
        <ExtensionFields
          // eslint-disable-next-line @eslint-react/no-array-index-key -- they have no identity of their own while their handle is being typed
          key={index}
          position={index + 1}
          extension={extension}
          onChange={(changed) => {
            onChange(value.map((one, at) => (at === index ? changed : one)));
          }}
          onRemove={() => {
            onChange(value.filter((_, at) => at !== index));
          }}
        />
      ))}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="self-start"
        disabled={value.length >= APP_EXTENSIONS_MAX}
        onClick={() => {
          onChange([...value, NEW]);
        }}
      >
        {t('add')}
      </Button>
    </fieldset>
  );
}

function ExtensionFields({
  position,
  extension,
  onChange,
  onRemove,
}: {
  readonly position: number;
  readonly extension: AppExtension;
  readonly onChange: (extension: AppExtension) => void;
  readonly onRemove: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apps.extensions');
  const id = useId();
  const { consent, handle, kind, name, url } = extension;
  const row = (key: string, label: string, control: ReactNode) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      {control}
    </div>
  );
  const choice = <T extends string>(
    key: string,
    value: T,
    options: readonly { readonly value: T; readonly label: string }[],
    onChoice: (value: T) => void,
  ) => (
    <Select
      value={value}
      onValueChange={(next) => {
        const chosen = options.find((option) => option.value === next);
        if (chosen !== undefined) onChoice(chosen.value);
      }}
    >
      <SelectTrigger id={`${id}-${key}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  return (
    <fieldset className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
      <legend className="px-1 text-sm">{t('numbered', { number: position })}</legend>
      {row(
        'kind',
        t('kind'),
        choice(
          'kind',
          kind,
          APP_EXTENSION_KINDS.map((one) => ({ value: one, label: t(`kinds.${one}`) })),
          (next) => {
            onChange({ ...extension, kind: next, consent: consentFor(next, consent) });
          },
        ),
      )}
      {row(
        'name',
        t('name'),
        <Input
          id={`${id}-name`}
          value={name}
          maxLength={APP_NAME_MAX}
          onChange={({ target }) => {
            onChange({ ...extension, name: target.value });
          }}
        />,
      )}
      {row(
        'handle',
        t('handle'),
        <Input
          id={`${id}-handle`}
          dir="ltr"
          value={handle}
          maxLength={APP_EXTENSION_HANDLE_MAX}
          placeholder={HANDLE_EXAMPLE}
          spellCheck={false}
          onChange={({ target }) => {
            onChange({ ...extension, handle: target.value.trim().toLowerCase() });
          }}
        />,
      )}
      {row(
        'url',
        t('url'),
        <Input
          id={`${id}-url`}
          type="url"
          dir="ltr"
          value={url}
          onChange={({ target }) => {
            onChange({ ...extension, url: target.value.trim() });
          }}
        />,
      )}
      {kind === 'block'
        ? null
        : row(
            'consent',
            t('consent'),
            choice(
              'consent',
              consent,
              APP_EXTENSION_CONSENTS.filter((one) => kind !== 'pixel' || one !== 'none').map(
                (one) => ({ value: one, label: t(`consents.${one}`) }),
              ),
              (next) => {
                onChange({ ...extension, consent: next });
              },
            ),
          )}
      <Button
        type="button"
        size="sm"
        variant="danger-ghost"
        className="self-end justify-self-start"
        aria-label={t('removeNumbered', { number: position })}
        onClick={onRemove}
      >
        {t('remove')}
      </Button>
    </fieldset>
  );
}
