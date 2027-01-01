// The segment editor (CUS-004; P6.1.2): the conditions of a saved filter over the store's customers,
// with the number of customers they match now.
import { ApiError } from '@sb/api-client';
import {
  CUSTOMER_LISTED_STATES,
  Segment as SegmentSchema,
  SEGMENT_CONDITIONS_MAX,
  SEGMENT_FIELDS,
  SEGMENT_MATCHES,
} from '@sb/contracts';
import { addressFormat, regionOptions } from '@sb/core/addresses';
import { countryOptions } from '@sb/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  Form,
  Page,
  PageHeader,
  SaveBar,
  SelectField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { type JSX, useMemo, useState } from 'react';
import { useFieldArray, useForm, useFormContext, useWatch } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, type Segment, segmentQuery } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { ConflictBanner } from '../components/conflict-banner.tsx';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { messageKeyOf, problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { useDebounced } from '../lists/use-debounced.ts';
import { can } from '../shell/navigation.ts';
import {
  conditionsOf,
  freshCondition,
  type MoneyConventions,
  RELATIONS,
  segmentBody,
  type SegmentValues,
  segmentValues,
} from './segment-form.ts';
import { AmountField } from '../components/amount-field.tsx';

const FORM_ID = 'segment-editor';

export function SegmentEditor({
  api,
  store,
  segment,
  conventions,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new segment. */
  readonly segment: Segment | null;
  readonly conventions: MoneyConventions;
}): JSX.Element {
  const t = useTranslations('admin.segments.editor');
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.segments.editor.errors');
  const describeFailure = useDescribeFailure();
  const editable = can(store, 'customers:write');
  const [version, setVersion] = useState(segment?.version ?? 0);
  const [conflict, setConflict] = useState<Segment | null>(null);
  const form = useForm<SegmentValues>({ defaultValues: segmentValues(segment, conventions) });
  const { isDirty } = form.formState;
  const params = { storeId: store.id };

  const showSaved = async (saved: Segment) => {
    setConflict(null);
    setVersion(saved.version);
    form.reset(segmentValues(saved, conventions));
    queryClient.setQueryData(segmentQuery(api, store.id, saved.id).queryKey, saved);
    await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'segments', 'list'] });
    await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'customers', 'list'] });
  };

  const save = useMutation({
    mutationFn: ({
      values,
      expectedVersion,
    }: {
      values: SegmentValues;
      expectedVersion: number;
    }) => {
      const request = segmentBody(values, conventions);
      if (!request.ok) throw new Error('The form was checked before saving');
      const { body } = request;
      return segment === null
        ? api.createSegment({ params, body })
        : api.updateSegment({
            params: { ...params, segmentId: segment.id },
            body,
            expectedVersion,
          });
    },
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      await showSaved(saved);
      toast({ title: segment === null ? t('created') : t('saved'), tone: 'success' });
      if (segment === null) {
        void navigate({
          // Leaving is what was asked for: the segment was saved.
          ignoreBlocker: true,
          to: '/stores/$storeId/segments/$segmentId',
          params: { ...params, segmentId: saved.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      const code = problemCodeOf(error);
      if (code === 'version_conflict' && error instanceof ApiError) {
        const current = SegmentSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (code === 'conflict') {
        form.setError('name', { type: 'taken' }, { shouldFocus: true });
        return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((values) => {
      const request = segmentBody(values, conventions);
      if (!request.ok) {
        request.issues.forEach(({ path, code }, index) => {
          form.setError(path as never, { type: code }, { shouldFocus: index === 0 });
        });
        return;
      }
      save.mutate({ values, expectedVersion });
    });

  return (
    <Page width="editor" className="pb-24">
      <UnsavedChanges when={isDirty && !save.isPending && !save.isSuccess} />
      <PageHeader
        title={segment === null ? t('newTitle') : segment.name}
        back={
          <Link
            to="/stores/$storeId/segments"
            params={params}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
        actions={
          segment === null ? null : (
            <>
              <Button asChild variant="secondary">
                <Link
                  to="/stores/$storeId/customers"
                  params={params}
                  search={{ segment: segment.id }}
                >
                  {t('viewCustomers')}
                </Link>
              </Button>
              {editable ? <DeleteSegment api={api} store={store} segment={segment} /> : null}
            </>
          )
        }
      />
      {conflict === null ? null : (
        <ConflictBanner
          texts={{
            title: t('conflictTitle'),
            description: t('conflictDescription'),
            reload: t('conflictReload'),
            overwrite: t('conflictOverwrite'),
          }}
          onReload={() => void showSaved(conflict)}
          onOverwrite={() => {
            setVersion(conflict.version);
            setConflict(null);
            void submit(conflict.version)();
          }}
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        className="gap-6"
        onSubmit={(event) => void submit(version)(event)}
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <Section title={t('details')}>
            <TextField name="name" label={t('name')} autoComplete="off" />
          </Section>
          <Conditions api={api} storeId={store.id} conventions={conventions} />
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty || segment === null}
          message={segment === null ? t('unsavedNew') : t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={segment === null ? t('create') : t('save')}
          onDiscard={() => {
            form.reset();
            if (segment === null) {
              void navigate({ to: '/stores/$storeId/segments', params, ignoreBlocker: true });
            }
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </Page>
  );
}

/** The conditions, and how many customers they match now. */
function Conditions({
  api,
  storeId,
  conventions,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly conventions: MoneyConventions;
}): JSX.Element {
  const t = useTranslations('admin.segments.editor');
  const form = useFormContext<SegmentValues>();
  const list = useFieldArray({ control: form.control, name: 'conditions' });
  const [values, match] = useWatch({ control: form.control, name: ['conditions', 'match'] });
  const read = conditionsOf(values, conventions);
  const asked = read.ok
    ? JSON.stringify({ match, conditions: JSON.stringify(read.conditions) })
    : null;
  const debounced = useDebounced(asked);
  const count = useQuery({
    queryKey: ['stores', storeId, 'segments', 'matches', debounced] as const,
    queryFn: ({ signal }) => {
      const query = JSON.parse(debounced ?? '') as { match: 'all' | 'any'; conditions: string };
      return api.countSegmentMatches({ params: { storeId }, query }, { signal });
    },
    enabled: debounced !== null,
    placeholderData: (previous) => previous,
  });
  return (
    <Section title={t('conditions')} description={t('conditionsDescription')}>
      <SelectField
        name="match"
        label={t('match')}
        options={SEGMENT_MATCHES.map((value) => ({ value, label: t(`matches.${value}`) }))}
        className="max-w-xs"
      />
      <ol className="flex flex-col gap-3">
        {list.fields.map(({ id }, index) => (
          <ConditionRow
            key={id}
            index={index}
            onRemove={
              list.fields.length > 1
                ? () => {
                    list.remove(index);
                  }
                : null
            }
          />
        ))}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {list.fields.length < SEGMENT_CONDITIONS_MAX ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              list.append(freshCondition('tag'));
            }}
          >
            <PlusIcon aria-hidden />
            {t('add')}
          </Button>
        ) : (
          <span />
        )}
        <p role="status" className="text-sm text-fg-muted">
          {asked === null
            ? t('incomplete')
            : count.isError
              ? t('unknown')
              : count.data === undefined || debounced === null
                ? t('counting')
                : t('count', { count: count.data.count })}
        </p>
      </div>
    </Section>
  );
}

function ConditionRow({
  index,
  onRemove,
}: {
  readonly index: number;
  readonly onRemove: (() => void) | null;
}): JSX.Element {
  const t = useTranslations('admin.segments.editor');
  const form = useFormContext<SegmentValues>();
  const path = `conditions.${index}` as const;
  const field = useWatch({ control: form.control, name: `${path}.field` });
  const position = index + 1;
  return (
    <li className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[11rem_12rem_minmax(0,1fr)_auto] sm:items-start">
      <SelectField
        name={`${path}.field`}
        label={t('field', { position })}
        options={SEGMENT_FIELDS.map((value) => ({ value, label: t(`fields.${value}`) }))}
        onValueChange={(next) => {
          // Another field compares in other ways and with other values.
          const known = SEGMENT_FIELDS.find((candidate) => candidate === next);
          if (known !== undefined)
            form.setValue(path, freshCondition(known), { shouldDirty: true });
        }}
      />
      <SelectField
        name={`${path}.relation`}
        label={t('relation', { position })}
        options={RELATIONS[field].map((value) => ({
          value,
          label: t(`relations.${messageKeyOf(value)}`),
        }))}
      />
      <ConditionValue index={index} field={field} />
      {onRemove === null ? null : (
        <Button
          type="button"
          variant="danger-ghost"
          size="icon"
          className="sm:mt-6"
          aria-label={t('remove', { position })}
          onClick={onRemove}
        >
          <Trash2Icon aria-hidden />
        </Button>
      )}
    </li>
  );
}

function ConditionValue({
  index,
  field,
}: {
  readonly index: number;
  readonly field: SegmentValues['conditions'][number]['field'];
}): JSX.Element {
  const t = useTranslations('admin.segments.editor');
  const tStates = useTranslations('admin.customers.states');
  const position = index + 1;
  const name = `conditions.${String(index)}.value`;
  const label = t('value', { position });
  if (field === 'location') return <LocationFields index={index} />;
  if (field === 'marketing') {
    return (
      <SelectField
        name={name}
        label={label}
        options={(['subscribed', 'not_subscribed'] as const).map((value) => ({
          value,
          label: t(`marketing.${messageKeyOf(value)}`),
        }))}
      />
    );
  }
  if (field === 'account') {
    return (
      <SelectField
        name={name}
        label={label}
        options={CUSTOMER_LISTED_STATES.map((value) => ({ value, label: tStates(value) }))}
      />
    );
  }
  if (field === 'totalSpent') return <AmountField name={name} label={label} />;
  return (
    <TextField
      name={name}
      label={label}
      autoComplete="off"
      {...(field === 'tag' ? {} : { inputMode: 'numeric' as const })}
    />
  );
}

/** A country, and one of its regions where its addresses have them. */
function LocationFields({ index }: { readonly index: number }): JSX.Element {
  const t = useTranslations('admin.segments.editor');
  const locale = useLocale();
  const form = useFormContext<SegmentValues>();
  const path = `conditions.${index}` as const;
  const country = useWatch({ control: form.control, name: `${path}.value` });
  const position = index + 1;
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const regions =
    country === '' || !addressFormat(country).fields.some(({ name }) => name === 'regionCode')
      ? []
      : regionOptions(country, locale);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SelectField
        name={`${path}.value`}
        label={t('country', { position })}
        placeholder={t('chooseCountry')}
        options={countries}
        onValueChange={() => {
          form.setValue(`${path}.region`, '');
        }}
      />
      {regions.length === 0 ? null : (
        <SelectField
          name={`${path}.region`}
          label={t('region', { position })}
          placeholder={t('anyRegion')}
          options={[
            // The country alone: any region of it.
            { value: country, label: t('anyRegion') },
            ...regions.map(({ value, label }) => ({ value: `${country}-${value}`, label })),
          ]}
        />
      )}
    </div>
  );
}

function DeleteSegment({
  api,
  store,
  segment,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly segment: Segment;
}): JSX.Element {
  const t = useTranslations('admin.segments.editor');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [asking, setAsking] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.deleteSegment({ params: { storeId: store.id, segmentId: segment.id } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      toast({ title: t('deleted'), tone: 'success' });
      await navigate({
        to: '/stores/$storeId/segments',
        params: { storeId: store.id },
        ignoreBlocker: true,
      });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'segments', 'list'] });
    },
    onError: (error) => {
      setAsking(false);
      toast({
        title: t('deleteFailed'),
        description:
          problemCodeOf(error) === 'conflict' ? t('deleteInUse') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  return (
    <>
      <Button
        variant="danger-outline"
        onClick={() => {
          setAsking(true);
        }}
      >
        {t('delete')}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('deleteTitle', { name: segment.name })}
        description={t('deleteDescription')}
        confirmLabel={t('deleteConfirm')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </>
  );
}
