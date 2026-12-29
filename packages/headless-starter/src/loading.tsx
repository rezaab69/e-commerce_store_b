// What a page shows while it asks the API, and when that fails.
import { StoreApiError } from '@sb/sdk/storefront';
import { type JSX, type ReactNode, useEffect, useState } from 'react';

import { TEXT } from './text.ts';

type Loaded<T> =
  | { readonly state: 'failed'; readonly error: unknown }
  | { readonly state: 'ready'; readonly value: T };

/** What the API says of a problem is meant for people to read. */
export function messageOf(error: unknown): string {
  if (error instanceof StoreApiError) {
    return error.status === 404 ? TEXT.notFound : (error.problem?.detail ?? TEXT.failed);
  }
  return error instanceof Error ? error.message : TEXT.failed;
}

/** Shows what `load` answers. Keep `load` the same function until it loads something else. */
export function Load<T>({
  load,
  label = TEXT.loading,
  children,
}: {
  readonly load: () => Promise<T>;
  readonly label?: string;
  readonly children: (value: T) => ReactNode;
}): JSX.Element {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{
    readonly to: () => Promise<T>;
    readonly attempt: number;
    readonly loaded: Loaded<T>;
  } | null>(null);
  useEffect(() => {
    let isCurrent = true;
    const settle = (loaded: Loaded<T>) => {
      if (isCurrent) setAnswer({ to: load, attempt, loaded });
    };
    load().then(
      (value) => {
        settle({ state: 'ready', value });
      },
      (error: unknown) => {
        settle({ state: 'failed', error });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [attempt, load]);
  // An answer to what was asked before is none to what is asked now.
  if (answer?.to !== load || answer.attempt !== attempt) return <p role="status">{label}</p>;
  const { loaded } = answer;
  switch (loaded.state) {
    case 'failed':
      return (
        <div role="alert">
          <p>{messageOf(loaded.error)}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt(attempt + 1);
            }}
          >
            {TEXT.again}
          </button>
        </div>
      );
    case 'ready':
      return <>{children(loaded.value)}</>;
  }
}
