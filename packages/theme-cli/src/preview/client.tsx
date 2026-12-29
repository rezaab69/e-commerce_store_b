// The preview in the browser: takes over the markup the server sent.
import type { ThemeDefinition } from '@sb/theme-sdk';
import { hydrateRoot } from 'react-dom/client';

import { PREVIEW_DATA, PREVIEW_ROOT } from './document.ts';
import { configure, Page, type PreviewPage } from './page.tsx';

export function start(theme: ThemeDefinition): void {
  const root = document.getElementById(PREVIEW_ROOT);
  const data = document.getElementById(PREVIEW_DATA)?.textContent;
  if (root === null || data === undefined) return;
  // Verified boundary: this tool's own server wrote it.
  const page = JSON.parse(data) as PreviewPage;
  configure(theme, page);
  hydrateRoot(root, <Page theme={theme} page={page} />);
}
