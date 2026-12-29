// `AppBlock` (storefront §3.2, §15; ADR-030): a block of an app that the store has, at the app's own
// address in a sandboxed frame apart from the page.
import type { JSX } from 'react';

import { AppFrame } from '../client/html-frame.tsx';
import { renderContext } from './context.ts';

export interface AppBlockProps {
  /** An `app_block` setting. */
  readonly block: string | null;
}

/** Nothing for a block that the store no longer has, such as after its app was uninstalled. */
export function AppBlock({ block }: AppBlockProps): JSX.Element | null {
  const { mode, store } = renderContext();
  const found = store.appBlocks?.find(({ id }) => id === block);
  if (found === undefined) return null;
  return <AppFrame src={found.url} title={found.name} inPreview={mode === 'draft'} />;
}
