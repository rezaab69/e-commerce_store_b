'use client';
// The contact form and the newsletter sign-up (CNT-006): forms that post to the store's own host and
// work without JavaScript; with it, the answer shows in place. The text comes from the server in the
// store's language.
import { HoneypotField, type ShopperFormState, useShopperForm } from '@sb/theme-sdk/client';
import { type JSX, type ReactNode, useId } from 'react';

export interface ShopperFormLabels {
  readonly sending: string;
  readonly sent: string;
  readonly invalid: string;
  readonly limited: string;
  readonly failed: string;
}

function Outcome({
  state,
  labels,
}: {
  readonly state: ShopperFormState;
  readonly labels: ShopperFormLabels;
}): JSX.Element {
  const shown = state === 'idle' ? null : labels[state];
  return (
    // Always there, so that assistive technology announces what appears in it.
    <p className="form-status" role={state === 'sent' || state === 'sending' ? 'status' : 'alert'}>
      {shown}
    </p>
  );
}

export function ShopperForm({
  action,
  labels,
  submit,
  className,
  children,
}: {
  readonly action: string;
  readonly labels: ShopperFormLabels;
  readonly submit: string;
  readonly className: string;
  readonly children: ReactNode;
}): JSX.Element {
  const { state, onSubmit } = useShopperForm();
  return (
    <form action={action} method="post" className={className} onSubmit={onSubmit}>
      {children}
      <HoneypotField />
      <button type="submit" className="button" disabled={state === 'sending'}>
        {submit}
      </button>
      <Outcome state={state} labels={labels} />
    </form>
  );
}

/** A labelled field, with an identifier of its own however many forms the page has. */
export function FormField({
  name,
  label,
  type = 'text',
  autoComplete,
  maxLength,
  labelHidden = false,
}: {
  readonly name: string;
  readonly label: string;
  readonly type?: 'text' | 'email' | 'textarea';
  readonly autoComplete: string;
  readonly maxLength: number;
  readonly labelHidden?: boolean;
}): JSX.Element {
  const id = useId();
  const shared = { id, name, maxLength, autoComplete, required: true, className: 'input' };
  return (
    <div className="field">
      <label htmlFor={id} className={labelHidden ? 'visually-hidden' : 'field__label'}>
        {label}
      </label>
      {type === 'textarea' ? (
        <textarea {...shared} rows={6} />
      ) : (
        <input {...shared} type={type} {...(labelHidden ? { placeholder: label } : {})} />
      )}
    </div>
  );
}
