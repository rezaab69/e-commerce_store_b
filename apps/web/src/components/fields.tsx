import type { JSX } from 'react';

import type { Field } from '../developers/reference.ts';
import { InlineText } from './article-text.tsx';

/** The fields of a body or an answer; those within one can be unfolded. */
export function Fields({
  fields,
  required,
}: {
  readonly fields: readonly Field[];
  /** How a field that must be there is marked. */
  readonly required: string;
}): JSX.Element {
  return (
    <ul className="fields" lang="en" dir="ltr">
      {fields.map((field) => (
        <li key={field.name}>
          <code>{field.name}</code> <span className="note">{field.type}</span>
          {field.required ? <strong className="note"> {required}</strong> : null}
          {field.description === null ? null : (
            <p>
              <InlineText text={field.description} />
            </p>
          )}
          {field.fields.length === 0 ? null : (
            <details>
              <summary>
                <code>{field.name}</code>
              </summary>
              <Fields fields={field.fields} required={required} />
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
