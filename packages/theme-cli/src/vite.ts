// Vite over a theme's folder: it compiles the theme and this tool's own pages into one graph, so
// that both use the same copy of the SDK and of React.
import type { Server } from 'node:http';
import { join, resolve } from 'node:path';

import type { ThemeDefinition } from '@sb/theme-sdk';
import react from '@vitejs/plugin-react';
import { createServer, searchForWorkspaceRoot, type ViteDevServer } from 'vite';

const PREVIEW = join(import.meta.dirname, 'preview');

/** The browser's entry: the theme and what takes over the page. */
export const CLIENT_ENTRY = '/@sb-theme/client';
const CLIENT_ID = '\0sb-theme-client';

const posix = (path: string): string => path.replaceAll('\\', '/');

/** With `http`, the server that shows the pages, a page in the browser follows each change. */
export async function serveTheme(folder: string, http?: Server): Promise<ViteDevServer> {
  const root = resolve(folder);
  return createServer({
    root,
    configFile: false,
    // A theme reads no environment: nothing of the developer's machine reaches the browser.
    envDir: false,
    appType: 'custom',
    logLevel: 'warn',
    server: {
      middlewareMode: true,
      ...(http === undefined ? { hmr: false, ws: false, watch: null } : { ws: { server: http } }),
      fs: { allow: [root, join(import.meta.dirname, '..'), searchForWorkspaceRoot(root)] },
    },
    resolve: { dedupe: ['react', 'react-dom', '@sb/theme-sdk'] },
    ssr: { noExternal: [/^@sb\//] },
    plugins: [
      react(),
      {
        name: 'sb-theme-client',
        resolveId: (id) => (id === CLIENT_ENTRY ? CLIENT_ID : undefined),
        load: (id) =>
          id === CLIENT_ID
            ? `import { theme } from ${JSON.stringify(`/@fs/${posix(join(root, 'src/theme.tsx')).replace(/^\//, '')}`)};
import { start } from ${JSON.stringify(`/@fs/${posix(join(PREVIEW, 'client.tsx')).replace(/^\//, '')}`)};
start(theme);`
            : undefined,
      },
    ],
  });
}

/** A module of this tool's pages, compiled in the theme's graph. */
export async function previewModule<T>(vite: ViteDevServer, file: string): Promise<T> {
  // Verified boundary: the file is this package's own, and the type is what it exports.
  return (await vite.ssrLoadModule(join(PREVIEW, file))) as T;
}

/**
 * The theme as its code is now.
 *
 * @throws {Error} what the code throws, or when it exports no theme.
 */
export async function loadTheme(vite: ViteDevServer): Promise<ThemeDefinition> {
  const { theme } = (await vite.ssrLoadModule('/src/theme.tsx')) as { readonly theme?: unknown };
  if (typeof theme !== 'object' || theme === null || !('kind' in theme) || theme.kind !== 'theme') {
    throw new Error('src/theme.tsx exports no theme: export the result of defineTheme as `theme`.');
  }
  return theme as ThemeDefinition;
}
