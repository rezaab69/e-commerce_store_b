// The fields of an address in the form of its country (CHK-003): which ones, in which order, what
// the country calls them, which are required, and a list of its regions.
import {
  type AddressFieldName,
  addressFormat,
  type AddressFormat,
  regionOptions,
} from '@sb/core/addresses';
import { SelectField, TextField } from '@sb/ui';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { messageKeyOf } from '../errors.ts';

/** What the country calls a field, in the reader's language. */
function useAddressLabel(): (name: AddressFieldName, format: AddressFormat) => string {
  const t = useTranslations('address');
  const tFields = useTranslations('admin.customers.addresses.fields');
  return (name, { cityLabel, postalLabel, regionLabel }) => {
    if (name === 'city') return t(`city.${messageKeyOf(cityLabel)}`);
    if (name === 'postalCode') return t(`postal.${messageKeyOf(postalLabel)}`);
    if (name === 'regionCode') return t(`region.${messageKeyOf(regionLabel)}`);
    return tFields(name);
  };
}

export function AddressFields({ countryCode }: { readonly countryCode: string }): JSX.Element {
  const t = useTranslations('admin.customers.addresses');
  const locale = useLocale();
  const labelOf = useAddressLabel();
  const format = addressFormat(countryCode);
  const regions = regionOptions(countryCode, locale);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {format.fields.map(({ name, required }) => {
        const own = labelOf(name, format);
        const label = required || name === 'address2' ? own : t('fields.optional', { label: own });
        if (name === 'regionCode') {
          return (
            <SelectField
              // Another country's list starts without a choice.
              key={`${name}-${countryCode}`}
              name={name}
              label={label}
              options={regions}
              placeholder={t('chooseRegion')}
            />
          );
        }
        const wide = name === 'address1' || name === 'address2';
        return (
          <TextField
            key={name}
            name={name}
            label={label}
            autoComplete="off"
            {...(wide ? { fieldClassName: 'sm:col-span-2' } : {})}
          />
        );
      })}
    </div>
  );
}
