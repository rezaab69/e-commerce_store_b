// What an API token, an app or a role may do, one checkbox for each permission under the part of the store it is about.
// Only what the person choosing may do can be chosen; what it has already stays visible.
import { type Permission, PERMISSIONS } from '@sb/contracts';
import { Checkbox, Label } from '@sb/ui';
import { type JSX, useId } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import type { MeStore } from '../api.ts';
import { can } from '../shell/navigation.ts';

type AreaOf<P extends string> = P extends `${infer Area}:${string}` ? Area : never;
type ActionOf<P extends string> = P extends `${string}:${infer Action}` ? Action : never;
type Area = AreaOf<Permission>;
type Action = ActionOf<Permission>;

const partsOf = (permission: Permission): readonly [Area, Action] =>
  // Verified boundary: a permission is `area:action`.
  permission.split(':') as [Area, Action];

const areasOf = (permissions: readonly Permission[]): readonly Area[] => [
  ...new Set(permissions.map((permission) => partsOf(permission)[0])),
];

/** Permissions in words, one line for each part of the store. */
export function PermissionList({
  permissions,
}: {
  readonly permissions: readonly string[];
}): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const locale = useLocale();
  const given = PERMISSIONS.filter((permission) => permissions.includes(permission));
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {areasOf(given).map((area) => {
        const actions = given
          .filter((permission) => partsOf(permission)[0] === area)
          .map((permission) => t(`actions.${partsOf(permission)[1]}`));
        return (
          <li key={area}>
            <span className="font-medium">{t(`areas.${area}`)}</span>{' '}
            <span className="text-fg-muted">
              {new Intl.ListFormat(locale, { type: 'unit' }).format(actions)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function PermissionPicker<P extends Permission>({
  store,
  offered,
  value,
  initial,
  error,
  help,
  onChange,
}: {
  /** Where the person who chooses works; `null` when what is chosen is not given yet. */
  readonly store: MeStore | null;
  /** What there is to choose from, in the catalog's order. */
  readonly offered: readonly P[];
  readonly value: readonly P[];
  /** What it has already, which may be kept or taken away. */
  readonly initial: readonly P[];
  readonly error: string | undefined;
  /** By default that of an API token. */
  readonly help?: string;
  readonly onChange: (value: readonly P[]) => void;
}): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const id = useId();
  return (
    <fieldset
      className="flex flex-col gap-3"
      aria-describedby={error === undefined ? `${id}-help` : `${id}-help ${id}-error`}
    >
      <legend className="mb-1 text-sm font-medium">{t('permissions')}</legend>
      <p id={`${id}-help`} className="text-sm text-fg-muted">
        {help ?? t('permissionsHelp')}
      </p>
      {error === undefined ? null : (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex max-h-72 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border bg-surface-raised">
        {areasOf(offered).map((area) => (
          <div
            key={area}
            role="group"
            aria-labelledby={`${id}-${area}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3"
          >
            <span id={`${id}-${area}`} className="w-32 text-sm font-medium">
              {t(`areas.${area}`)}
            </span>
            {offered
              .filter((permission) => partsOf(permission)[0] === area)
              .map((permission) => {
                const allowed =
                  store === null || can(store, permission) || initial.includes(permission);
                const boxId = `${id}-${permission}`;
                return (
                  <span key={permission} className="flex items-center gap-2">
                    <Checkbox
                      id={boxId}
                      disabled={!allowed}
                      checked={value.includes(permission)}
                      onChange={({ target: { checked } }) => {
                        onChange(
                          checked
                            ? [...value, permission]
                            : value.filter((given) => given !== permission),
                        );
                      }}
                    />
                    <Label htmlFor={boxId} className="font-normal">
                      {t(`actions.${partsOf(permission)[1]}`)}
                    </Label>
                  </span>
                );
              })}
          </div>
        ))}
      </div>
    </fieldset>
  );
}
