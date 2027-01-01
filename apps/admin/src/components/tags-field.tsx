// The tags of a product, a customer, an order or an article: chips that can be taken away one by one,
// and a field for the next. A comma, Enter or leaving the field makes a chip of what was typed; the
// form's value stays the text between commas that its request is made of (tags.ts).
import { cn, FormField } from '@sb/ui';
import { XIcon } from 'lucide-react';
import { type JSX, useRef, useState } from 'react';
import { useController, useFormState } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { tagsOfText, textOfTags, typedTags } from './tags.ts';

export function TagsField({
  name,
  label,
  description,
}: {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
}): JSX.Element {
  const t = useTranslations('admin.tags');
  const { field } = useController({ name });
  const value = typeof field.value === 'string' ? field.value : '';
  const [draft, setDraft] = useState('');
  const { isSubmitting } = useFormState();
  // The value has the tag being written already: sending it makes a chip of it.
  if (isSubmitting && draft !== '') setDraft('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  // A value from elsewhere, such as the saved one after discarding, has no tag being written.
  const isOwn = draft !== '' && (value === draft.trim() || value.endsWith(`, ${draft.trim()}`));
  const written = isOwn ? draft : '';
  const tags = tagsOfText(value.slice(0, value.length - written.trim().length));

  const change = (next: readonly string[], nextDraft: string) => {
    setDraft(nextDraft);
    field.onChange(textOfTags(next, nextDraft));
  };
  const commit = () => {
    if (written !== '') change(tagsOfText(textOfTags(tags, written)), '');
  };
  return (
    <FormField name={name} label={label} description={description}>
      {(control) => (
        <div
          className={cn(
            'flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-md border border-border-strong bg-surface-raised p-1 shadow-xs transition-[border-color,box-shadow] duration-(--sb-duration-fast) hover:border-fg-muted has-[input:focus-visible]:border-accent has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-accent/25 has-[input:disabled]:opacity-60 pointer-coarse:min-h-11',
            control['aria-invalid'] && 'border-danger',
          )}
        >
          {tags.length === 0 ? null : (
            <ul className="contents">
              {tags.map((tag) => (
                <li
                  key={tag}
                  className="inline-flex max-w-full items-center rounded-full bg-accent-soft ps-2.5 text-xs font-medium text-on-accent-soft"
                >
                  <bdi className="truncate py-1">{tag}</bdi>
                  <button
                    type="button"
                    aria-label={t('remove', { tag })}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-accent hover:text-on-accent disabled:pointer-events-none pointer-coarse:size-9"
                    onClick={() => {
                      change(
                        tags.filter((each) => each !== tag),
                        written,
                      );
                      inputRef.current?.focus();
                    }}
                  >
                    <XIcon aria-hidden className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <input
            {...control}
            ref={(element) => {
              inputRef.current = element;
              field.ref(element);
            }}
            name={name}
            type="text"
            autoComplete="off"
            value={written}
            className="h-7 min-w-24 flex-1 bg-transparent px-2 text-sm outline-none pointer-coarse:text-base"
            onChange={(event) => {
              const typed = typedTags(event.target.value);
              change(tagsOfText(textOfTags([...tags, ...typed.whole])), typed.draft);
            }}
            onBlur={(event) => {
              // A chip may take a line of its own and move the button being pressed from under the
              // pointer; the value is whole without it.
              if (!(event.relatedTarget instanceof HTMLButtonElement)) commit();
              field.onBlur();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && written.trim() !== '') {
                event.preventDefault();
                commit();
              } else if (event.key === 'Backspace' && written === '' && tags.length > 0) {
                event.preventDefault();
                change(tags.slice(0, -1), '');
              }
            }}
          />
        </div>
      )}
    </FormField>
  );
}
