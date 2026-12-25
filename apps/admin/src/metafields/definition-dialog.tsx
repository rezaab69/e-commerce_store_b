import {
  METAFIELD_DESCRIPTION_MAX_LENGTH,
  METAFIELD_KEY_PATTERN,
  METAFIELD_NAME_MAX_LENGTH,
  METAFIELD_TYPES,
  VISIBLE_METAFIELD_OWNERS,
} from '@sb/contracts';
import { decimalInputOf, parseDecimalInput } from '@sb/i18n';
import { CheckboxField, Form, SelectField, TextareaField, TextField, useToast } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import type { AdminApi, MetafieldDefinition } from '../api.ts';
import {
  applyFieldIssues,
  messageKeyOf,
  problemCodeOf,
  useDescribeError,
  useDescribeFailure,
} from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import type { OwnerType } from './metafield-form.ts';

interface Values {
  readonly name: string;
  readonly key: string;
  readonly type: MetafieldDefinition['type'];
  readonly description: string;
  /** As typed, in the admin's language; empty for none. */
  readonly min: string;
  readonly max: string;
  /** One on each line. */
  readonly choices: string;
  readonly isVisible: boolean;
}

const BOUNDED: ReadonlySet<Values['type']> = new Set([
  'text',
  'multiline_text',
  'rich_text',
  'number',
]);
const FIELDS = ['name', 'key', 'description', 'isVisible'] as const;
/** Where the API says a rule is wrong, and the field that holds it. */
const RULES = { 'rules.min': 'min', 'rules.max': 'max', 'rules.choices': 'choices' } as const;

const isShownTo = (ownerType: OwnerType) =>
  (VISIBLE_METAFIELD_OWNERS as readonly OwnerType[]).includes(ownerType);

function valuesOf(definition: MetafieldDefinition | null, locale: string): Values {
  const bound = (value: number | null | undefined) =>
    value === null || value === undefined
      ? ''
      : decimalInputOf(value.toFixed(6) as `${number}`, locale, 6);
  return {
    name: definition?.name ?? '',
    key: definition?.key ?? '',
    type: definition?.type ?? 'text',
    description: definition?.description ?? '',
    min: bound(definition?.rules.min),
    max: bound(definition?.rules.max),
    choices: definition?.rules.choices.join('\n') ?? '',
    isVisible: definition?.isVisible ?? false,
  };
}

/** Adds a field to a kind of record, or edits `definition`, whose key and type stay. */
export function DefinitionDialog({
  api,
  storeId,
  ownerType,
  definition,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly ownerType: OwnerType;
  /** `null` for a new one. */
  readonly definition: MetafieldDefinition | null;
  readonly onSaved: () => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.metafields');
  const locale = useLocale();
  const formId = useId();
  const toast = useToast();
  const describeError = useDescribeError('admin.metafields.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<Values>({ defaultValues: valuesOf(definition, locale) });
  const type = useWatch({ control: form.control, name: 'type' });
  const save = useMutation({
    mutationFn: ({
      key,
      type: ofType,
      ...body
    }: Omit<Parameters<AdminApi['createMetafieldDefinition']>[0]['body'], 'ownerType'>) =>
      definition === null
        ? api.createMetafieldDefinition({
            params: { storeId },
            body: { ownerType, key, type: ofType, ...body },
          })
        : api.updateMetafieldDefinition({
            params: { storeId, metafieldDefinitionId: definition.id },
            body,
            expectedVersion: definition.version,
          }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await onSaved();
      toast({ title: t('definitionSaved'), tone: 'success' });
      onClose();
    },
    onError: async (error) => {
      const rest = applyFieldIssues(error, form.setError, FIELDS);
      let placed = Object.keys(form.formState.errors).length > 0 && rest.length === 0;
      for (const { path, code, message } of rest) {
        const field = Object.entries(RULES).find(([known]) => path.startsWith(known))?.[1];
        if (field === undefined) continue;
        form.setError(field, { type: code, message, types: { server: true } });
        placed = true;
      }
      if (placed) return;
      const isStale = problemCodeOf(error) === 'version_conflict';
      if (isStale) await onSaved();
      form.setError('root', { message: isStale ? t('changedMeanwhile') : describeFailure(error) });
    },
  });
  const submit = form.handleSubmit((values) => {
    const wrong: (keyof Values)[] = [];
    const bound = (field: 'min' | 'max') => {
      const text = values[field].trim();
      if (text === '' || !BOUNDED.has(values.type)) return null;
      const isNegative = /^[-−]/u.test(text);
      const decimal = parseDecimalInput(isNegative ? text.slice(1) : text, locale, 6);
      if (decimal === null) wrong.push(field);
      return decimal === null ? null : Number(decimal) * (isNegative ? -1 : 1);
    };
    const rules = {
      min: bound('min'),
      max: bound('max'),
      choices:
        values.type === 'text'
          ? values.choices.split('\n').flatMap((line) => line.trim() || [])
          : [],
    };
    const [key, name] = [values.key.trim(), values.name.trim()];
    if (name === '') form.setError('name', { type: 'required' }, { shouldFocus: true });
    if (!METAFIELD_KEY_PATTERN.test(key)) form.setError('key', { type: 'invalid_format' });
    for (const field of wrong) form.setError(field, { type: 'invalid_number' });
    if (name === '' || !METAFIELD_KEY_PATTERN.test(key) || wrong.length > 0) return;
    save.mutate({
      name,
      key,
      type: values.type,
      description: values.description.trim(),
      rules,
      isVisible: values.isVisible,
    });
  });
  const isNumber = type === 'number';
  return (
    <FormDialog
      title={
        definition === null
          ? t('addTo', { owner: t(`owners.${ownerType}`) })
          : t('editNamed', { name: definition.name })
      }
      description={t('dialogDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={save.isPending} className="contents">
          <TextField name="name" label={t('fields.name')} maxLength={METAFIELD_NAME_MAX_LENGTH} />
          {definition === null ? (
            <>
              <TextField
                name="key"
                dir="ltr"
                label={t('fields.key')}
                description={t('keyHelp')}
                maxLength={40}
              />
              <SelectField
                name="type"
                label={t('fields.type')}
                description={t('typeHelp')}
                options={METAFIELD_TYPES.map((value) => ({
                  value,
                  label: t(`types.${messageKeyOf(value)}`),
                }))}
              />
            </>
          ) : null}
          <TextField
            name="description"
            label={t('fields.description')}
            description={t('descriptionHelp')}
            maxLength={METAFIELD_DESCRIPTION_MAX_LENGTH}
          />
          {BOUNDED.has(type) ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="min"
                inputMode="decimal"
                label={t(isNumber ? 'fields.min' : 'fields.minLength')}
              />
              <TextField
                name="max"
                inputMode="decimal"
                label={t(isNumber ? 'fields.max' : 'fields.maxLength')}
              />
            </div>
          ) : null}
          {type === 'text' ? (
            <TextareaField
              name="choices"
              rows={3}
              dir="auto"
              label={t('fields.choices')}
              description={t('choicesHelp')}
            />
          ) : null}
          {isShownTo(ownerType) ? (
            <CheckboxField
              name="isVisible"
              label={t('fields.isVisible')}
              description={t('visibleHelp')}
            />
          ) : null}
        </fieldset>
      </Form>
    </FormDialog>
  );
}
