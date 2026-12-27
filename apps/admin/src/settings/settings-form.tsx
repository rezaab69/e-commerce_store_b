// The form of one group of a store's settings (UX §6.1): its save bar, what a refused field says, and
// what happens when the group changed meanwhile. The groups share one version, so a save elsewhere
// is met often: what is on the screen stays, and saving again takes it.
import { ApiError } from '@sb/api-client';
import type { Permission } from '@sb/contracts';
import { Banner, type DescribeError, Form, SaveBar, useToast } from '@sb/ui';
import { type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query';
import { type JSX, type ReactNode, useState } from 'react';
import { type DefaultValues, type FieldPath, type FieldValues, useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { MeStore } from '../api.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { applyFieldIssues, problemCodeOf, statusOf, useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';

interface Versioned {
  readonly version: number;
}

export interface SettingsFormProps<S extends Versioned, V extends FieldValues> {
  /** Names the form in the page. */
  readonly id: string;
  readonly store: MeStore;
  readonly settings: S;
  readonly queryKey: QueryKey;
  readonly valuesOf: (settings: S) => V;
  readonly save: (values: V, expectedVersion: number) => Promise<S>;
  /** The fields the API may refuse, by the names the form has them under. */
  readonly fields?: readonly FieldPath<V>[];
  readonly describeError: DescribeError;
  /** What it takes to change the group. */
  readonly permission?: Permission;
  readonly children: ReactNode;
}

const versionOf = (current: unknown): number | null =>
  typeof current === 'object' &&
  current !== null &&
  'version' in current &&
  typeof current.version === 'number'
    ? current.version
    : null;

export function SettingsForm<S extends Versioned, V extends FieldValues>({
  id,
  store,
  settings,
  queryKey,
  valuesOf,
  save,
  fields = [],
  describeError,
  permission = 'settings:write',
  children,
}: SettingsFormProps<S, V>): JSX.Element {
  const t = useTranslations('admin.settings.form');
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const editable = can(store, permission);
  const [version, setVersion] = useState(settings.version);
  // Verified boundary: a whole set of values is a set of default values.
  const form = useForm<V>({ defaultValues: valuesOf(settings) as DefaultValues<V> });
  const { isDirty } = form.formState;
  const saving = useMutation({
    mutationFn: (values: V) => save(values, version),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKey, saved);
      setVersion(saved.version);
      form.reset(valuesOf(saved));
      toast({ title: t('saved'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'settings'] });
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = versionOf(error.current);
        if (current !== null) setVersion(current);
        toast({ title: t('conflictTitle'), description: t('conflictDescription') });
        return;
      }
      const isAboutFields = statusOf(error) === 422;
      if (isAboutFields && applyFieldIssues(error, form.setError, fields).length === 0) return;
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <UnsavedChanges when={isDirty && !saving.isPending} />
      {editable ? null : <Banner title={t('readOnly')} />}
      <Form
        id={id}
        form={form}
        describeError={describeError}
        className="max-w-3xl gap-6"
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            saving.mutate(values);
          })(event)
        }
      >
        <fieldset disabled={!editable || saving.isPending} className="contents">
          {children}
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty}
          message={t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={t('save')}
          onDiscard={() => {
            form.reset();
          }}
          form={id}
          saving={saving.isPending}
        />
      ) : null}
    </>
  );
}
