import { Button, Input } from '@sb/ui';
import { type JSX, type ReactNode, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

/**
 * A search that runs when it is sent, not as one types: each is an entry of the audit log. What is
 * searched is in the address.
 */
export function SearchBox({
  children,
  help,
  onSearch,
  value,
}: {
  /** Filters beside it. */
  readonly children?: ReactNode;
  readonly help: string;
  readonly onSearch: (q: string) => void;
  readonly value: string;
}): JSX.Element {
  const t = useTranslations('search');
  const id = useId();
  const [text, setText] = useState(value);
  return (
    <form
      role="search"
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch(text.trim());
      }}
    >
      <div className="flex min-w-64 flex-1 flex-col gap-1.5">
        <label htmlFor={id} className="text-sm text-fg-muted">
          {help}
        </label>
        <Input
          id={id}
          type="search"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </div>
      {children}
      <Button type="submit">{t('submit')}</Button>
    </form>
  );
}
