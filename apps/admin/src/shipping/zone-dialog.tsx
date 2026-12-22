import { SHIPPING_NAME_MAX_LENGTH } from '@sb/contracts';
import { addressFormat, regionOptions } from '@sb/core/addresses';
import { countryOptions } from '@sb/i18n';
import { Checkbox, Form, Input, Label, TextField, useToast } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import type { ShippingZone } from './rate-form.ts';

/** The countries of a zone, each with the regions shipped to; none for the whole country. */
type Chosen = ReadonlyMap<string, readonly string[]>;

const without = (list: readonly string[], value: string) => list.filter((one) => one !== value);

/** Adds a zone, or edits `zone`. */
export function ZoneDialog({
  api,
  storeId,
  zone,
  zones,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  /** `null` for a new zone. */
  readonly zone: ShippingZone | null;
  /** Every zone of the store: the countries of the others cannot be chosen. */
  readonly zones: readonly ShippingZone[];
  readonly onSaved: () => Promise<unknown>;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.shipping.zone');
  const tShipping = useTranslations('admin.settings.shipping');
  const formId = useId();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.shipping.zone.errors');
  const describeFailure = useDescribeFailure();
  const [chosen, setChosen] = useState<Chosen>(
    () =>
      new Map(zone?.countries.map(({ countryCode, regionCodes }) => [countryCode, regionCodes])),
  );
  const [problem, setProblem] = useState<'required' | 'taken' | null>(null);
  const form = useForm<{ name: string }>({ defaultValues: { name: zone?.name ?? '' } });
  const save = useMutation({
    mutationFn: (name: string) => {
      const countries = [...chosen].map(([countryCode, regionCodes]) => ({
        countryCode,
        regionCodes: [...regionCodes],
      }));
      const body = { name, countries };
      return zone === null
        ? api.createShippingZone({ params: { storeId }, body })
        : api.updateShippingZone({ params: { storeId, shippingZoneId: zone.id }, body });
    },
    meta: { failures: 'local' },
    onSuccess: async () => {
      await onSaved();
      toast({ title: t('saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'conflict') {
        setProblem('taken');
        void onSaved();
      } else {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  const submit = form.handleSubmit(({ name }) => {
    const named = name.trim();
    if (named === '') form.setError('name', { type: 'too_small' }, { shouldFocus: true });
    if (chosen.size === 0) setProblem('required');
    if (named !== '' && chosen.size > 0) save.mutate(named);
  });
  return (
    <FormDialog
      title={zone === null ? t('addTitle') : t('editTitle')}
      description={t('description')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={tShipping('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={save.isPending} className="contents">
          <TextField
            name="name"
            label={t('name')}
            description={t('nameHelp')}
            maxLength={SHIPPING_NAME_MAX_LENGTH}
          />
          <CountryChoice
            chosen={chosen}
            others={zones.filter(({ id }) => id !== zone?.id)}
            problem={problem}
            onChange={(next) => {
              setProblem(null);
              setChosen(next);
            }}
          />
        </fieldset>
      </Form>
    </FormDialog>
  );
}

/** Checkboxes for the countries, found by name, and for the regions of those chosen. */
function CountryChoice({
  chosen,
  others,
  problem,
  onChange,
}: {
  readonly chosen: Chosen;
  readonly others: readonly ShippingZone[];
  readonly problem: 'required' | 'taken' | null;
  readonly onChange: (chosen: Chosen) => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.shipping.zone');
  const locale = useLocale();
  const searchId = useId();
  const problemId = useId();
  const [search, setSearch] = useState('');
  // As the dialog opened: neither the order nor what is unfolded moves while someone chooses.
  const [before] = useState(chosen);
  const countries = useMemo(() => {
    const all = countryOptions(locale);
    const isChosen = ({ value }: { readonly value: string }) => before.has(value);
    return [...all.filter(isChosen), ...all.filter((country) => !isChosen(country))];
  }, [locale, before]);
  const takenBy = useMemo(
    () =>
      new Map(
        others.flatMap(({ name, countries: list }) =>
          list.map(({ countryCode }) => [countryCode, name] as const),
        ),
      ),
    [others],
  );
  const words = search.trim().toLocaleLowerCase(locale);
  const shown = countries.filter(({ label }) => label.toLocaleLowerCase(locale).includes(words));
  const change = (country: string, regions: readonly string[] | null) => {
    const next = new Map(chosen);
    if (regions === null) next.delete(country);
    else next.set(country, regions);
    onChange(next);
  };
  const withRegions = countries.filter(
    ({ value }) => chosen.has(value) && addressFormat(value).regions.length > 0,
  );
  return (
    <>
      <fieldset
        className="flex flex-col gap-2"
        {...(problem === null ? {} : { 'aria-describedby': problemId })}
      >
        <legend className="text-sm font-medium">{t('countries')}</legend>
        <Label htmlFor={searchId} className="sr-only">
          {t('search')}
        </Label>
        <Input
          id={searchId}
          type="search"
          placeholder={t('search')}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          onKeyDown={(event) => {
            // Enter here looks for a country; it does not save the zone.
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
        <ul
          // Scrolls: the keyboard reaches it through its checkboxes.
          className="flex max-h-56 flex-col overflow-y-auto rounded-md border border-border p-2"
        >
          {shown.map(({ value, label }) => {
            const taken = takenBy.get(value);
            return (
              <li key={value}>
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  <Checkbox
                    checked={chosen.has(value)}
                    disabled={taken !== undefined}
                    onChange={(event) => {
                      change(value, event.target.checked ? [] : null);
                    }}
                  />
                  {taken === undefined ? label : t('inZone', { country: label, zone: taken })}
                </label>
              </li>
            );
          })}
          {shown.length === 0 ? <li className="text-sm text-fg-muted">{t('noMatch')}</li> : null}
        </ul>
        <p role="status" className="text-sm text-fg-muted">
          {t('selected', { count: chosen.size })}
        </p>
        {problem === null ? null : (
          <p id={problemId} role="alert" className="text-sm text-danger">
            {t(`errors.countries.${problem}`)}
          </p>
        )}
      </fieldset>
      {withRegions.map(({ value, label }) => {
        const picked = chosen.get(value) ?? [];
        return (
          <details key={value} open={(before.get(value) ?? []).length > 0} className="text-sm">
            <summary className="cursor-pointer py-1 font-medium">
              {t('regionsOf', { country: label })}
            </summary>
            <p className="text-fg-muted">{t('regionsHelp')}</p>
            <ul className="grid max-h-48 overflow-y-auto sm:grid-cols-2">
              {regionOptions(value, locale).map((region) => (
                <li key={region.value}>
                  <label className="flex min-h-9 items-center gap-2">
                    <Checkbox
                      checked={picked.includes(region.value)}
                      onChange={(event) => {
                        change(
                          value,
                          event.target.checked
                            ? [...picked, region.value]
                            : without(picked, region.value),
                        );
                      }}
                    />
                    {region.label}
                  </label>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </>
  );
}
