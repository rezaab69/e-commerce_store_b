// Fields for amounts of money: the thousands are grouped while somebody types, in the way of the
// admin's language (`2,850,000`). What is stored stays a number: the forms read the text through
// `parseAmountInput()` into minor units, whatever its separators are.
import { groupAmountInput } from '@sb/i18n';
import { FormField, Input, TextField, type TextFieldProps } from '@sb/ui';
import { type ComponentProps, type JSX, useRef } from 'react';
import { useFormContext } from 'react-hook-form';
import { useLocale } from 'use-intl';

type AmountInputProps = Omit<ComponentProps<'input'>, 'inputMode' | 'type'>;

export function AmountInput({
  onChange,
  onFocus,
  onKeyDown,
  ...props
}: AmountInputProps): JSX.Element {
  const locale = useLocale();
  // What the field held before the edit tells typed separators from the field's own.
  const beforeRef = useRef('');
  return (
    <Input
      autoComplete="off"
      {...props}
      inputMode="decimal"
      onFocus={(event) => {
        beforeRef.current = event.currentTarget.value;
        onFocus?.(event);
      }}
      onKeyDown={(event) => {
        beforeRef.current = event.currentTarget.value;
        onKeyDown?.(event);
      }}
      onChange={(event) => {
        const field = event.currentTarget;
        const typed = { text: field.value, cursor: field.selectionStart ?? field.value.length };
        const { text, cursor } = groupAmountInput(beforeRef.current, typed, locale);
        if (text !== typed.text) {
          field.value = text;
          field.setSelectionRange(cursor, cursor);
        }
        beforeRef.current = text;
        onChange?.(event);
      }}
    />
  );
}

/** An amount of the form, as `TextField` is a text of it. */
export function AmountField({
  name,
  label,
  description,
  fieldClassName,
  ...input
}: TextFieldProps): JSX.Element {
  const { register } = useFormContext();
  return (
    <FormField
      name={name}
      label={label}
      description={description}
      {...(fieldClassName === undefined ? {} : { className: fieldClassName })}
    >
      {(control) => <AmountInput {...input} {...control} {...register(name)} />}
    </FormField>
  );
}

/** A number with decimals that is no amount, where a field changes between the two: a weight, a share. */
export function DecimalField(props: TextFieldProps): JSX.Element {
  return <TextField autoComplete="off" {...props} inputMode="decimal" />;
}
