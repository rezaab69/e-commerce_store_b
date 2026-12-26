// Form fields bound to React Hook Form (engineering standards §7.1). The app validates a form with
// the Zod schema of its API contract and maps the API's field issues back onto the same fields;
// these components show each field's label, help and error, wired for assistive technology.
// They contain no text: the app's `describeError` turns an error into a message of its catalog.
import { type ComponentProps, createContext, type JSX, type ReactNode, use, useId } from 'react';
import {
  Controller,
  type FieldError,
  type FieldValues,
  FormProvider,
  useFormContext,
  useFormState,
  type UseFormReturn,
} from 'react-hook-form';

import { cn } from '../cn.ts';
import { Checkbox } from './checkbox.tsx';
import { Input, Label, Textarea } from './input.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select.tsx';

/** Turns a field's error into the message shown under it. */
export type DescribeError = (name: string, error: FieldError) => string;

const DescribeErrorContext = createContext<DescribeError | null>(null);

export interface FormProps<T extends FieldValues> extends Omit<ComponentProps<'form'>, 'onSubmit'> {
  /** What `useForm` returned. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the transformed values are the caller's
  readonly form: UseFormReturn<T, any, any>;
  /** Usually `form.handleSubmit(save)`. */
  readonly onSubmit: NonNullable<ComponentProps<'form'>['onSubmit']>;
  readonly describeError: DescribeError;
}

/**
 * A form whose fields validate with the form's resolver; the browser's own validation is off,
 * so that every message comes from the app's catalog.
 */
export function Form<T extends FieldValues>({
  form,
  describeError,
  className,
  children,
  ...props
}: FormProps<T>): JSX.Element {
  return (
    <FormProvider {...form}>
      <DescribeErrorContext value={describeError}>
        <form noValidate className={cn('flex flex-col gap-4', className)} {...props}>
          {children}
        </form>
      </DescribeErrorContext>
    </FormProvider>
  );
}

/** What a field's control receives to be labelled and described. */
export interface FieldControlProps {
  readonly id: string;
  readonly 'aria-invalid': boolean;
  readonly 'aria-describedby': string | undefined;
}

export interface FormFieldProps {
  /** The field's path in the form values: `address.city`. */
  readonly name: string;
  readonly label: string;
  /** Help for anything non-obvious (UX §5). */
  readonly description?: ReactNode;
  readonly className?: string;
  readonly children: (control: FieldControlProps) => ReactNode;
}

/** A label, a control, its help and its error, tied together by identifiers. */
export function FormField({
  name,
  label,
  description,
  className,
  children,
}: FormFieldProps): JSX.Element {
  const id = useId();
  const describe = use(DescribeErrorContext);
  const { getFieldState } = useFormContext();
  // Subscribes to this field's state only.
  const fieldState = useFormState({ name });
  const { error } = getFieldState(name, fieldState);
  const descriptionId = description === undefined ? undefined : `${id}-description`;
  const errorId = error === undefined ? undefined : `${id}-error`;
  const describedBy = [errorId, descriptionId].filter(Boolean).join(' ') || undefined;
  return (
    <div data-slot="form-field" className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children({ id, 'aria-invalid': error !== undefined, 'aria-describedby': describedBy })}
      {description === undefined ? null : (
        <p id={descriptionId} className="text-sm text-fg-muted">
          {description}
        </p>
      )}
      {error === undefined ? null : (
        <p id={errorId} data-slot="form-field-error" className="text-sm font-medium text-danger">
          {describe === null ? error.message : describe(name, error)}
        </p>
      )}
    </div>
  );
}

export interface TextFieldProps
  extends
    Omit<ComponentProps<'input'>, 'name' | 'id' | 'children'>,
    Pick<FormFieldProps, 'name' | 'label' | 'description'> {
  readonly fieldClassName?: string;
}

/** A text field of the form: email, password and the other input types. */
export function TextField({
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
      {(control) => <Input {...input} {...control} {...register(name)} />}
    </FormField>
  );
}

export interface TextareaFieldProps
  extends
    Omit<ComponentProps<'textarea'>, 'name' | 'id' | 'children'>,
    Pick<FormFieldProps, 'name' | 'label' | 'description'> {
  readonly fieldClassName?: string;
}

/** A multi-line text field of the form. */
export function TextareaField({
  name,
  label,
  description,
  fieldClassName,
  ...textarea
}: TextareaFieldProps): JSX.Element {
  const { register } = useFormContext();
  return (
    <FormField
      name={name}
      label={label}
      description={description}
      {...(fieldClassName === undefined ? {} : { className: fieldClassName })}
    >
      {(control) => <Textarea {...textarea} {...control} {...register(name)} />}
    </FormField>
  );
}

export interface CheckboxFieldProps extends Omit<
  ComponentProps<'input'>,
  'name' | 'id' | 'children' | 'type' | 'ref'
> {
  readonly name: string;
  readonly label: string;
  readonly description?: ReactNode;
}

/** A yes-or-no field of the form: the box before its label, its help below. */
export function CheckboxField({
  name,
  label,
  description,
  className,
  ...input
}: CheckboxFieldProps): JSX.Element {
  const id = useId();
  const { register } = useFormContext();
  const descriptionId = description === undefined ? undefined : `${id}-description`;
  return (
    <div data-slot="checkbox-field" className={cn('flex gap-2', className)}>
      <Checkbox
        id={id}
        className="mt-0.5"
        aria-describedby={descriptionId}
        {...input}
        {...register(name)}
      />
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        {description === undefined ? null : (
          <p id={descriptionId} className="text-sm text-fg-muted">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

export interface SelectFieldOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectFieldProps extends Pick<FormFieldProps, 'name' | 'label' | 'description'> {
  readonly options: readonly SelectFieldOption[];
  /** Shown while nothing is chosen. */
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly className?: string;
  /** After the form has taken the choice: for fields that depend on it. */
  readonly onValueChange?: (value: string) => void;
}

/** A choice of one option, for the form; typing selects the option that starts so. */
export function SelectField({
  name,
  label,
  description,
  options,
  placeholder,
  disabled,
  className,
  onValueChange,
}: SelectFieldProps): JSX.Element {
  const { control } = useFormContext();
  return (
    <FormField
      name={name}
      label={label}
      description={description}
      {...(className === undefined ? {} : { className })}
    >
      {(aria) => (
        <Controller
          name={name}
          control={control}
          render={({ field }) => (
            <Select
              name={field.name}
              value={typeof field.value === 'string' ? field.value : ''}
              onValueChange={(value) => {
                field.onChange(value);
                onValueChange?.(value);
              }}
              {...(disabled === undefined ? {} : { disabled })}
            >
              <SelectTrigger {...aria} ref={field.ref} onBlur={field.onBlur}>
                <SelectValue {...(placeholder === undefined ? {} : { placeholder })} />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      )}
    </FormField>
  );
}
