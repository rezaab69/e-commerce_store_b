import { TextField } from '@sb/ui';
import type { JSX } from 'react';

/** The field `code`: six digits of an app, or where they are taken a recovery code. */
export function CodeField({
  label,
  description,
}: {
  readonly label: string;
  readonly description?: string;
}): JSX.Element {
  return (
    <TextField
      name="code"
      label={label}
      {...(description === undefined ? {} : { description })}
      autoComplete="one-time-code"
      autoCapitalize="off"
      spellCheck={false}
      dir="ltr"
      required
    />
  );
}
