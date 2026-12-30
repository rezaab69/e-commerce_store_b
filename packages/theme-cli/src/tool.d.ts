// The types of this package for a program that is no theme, such as the API's tests. The code's own
// lead to the preview's pages, which only a compiler set up for React and a browser can read.
// `tool.test.ts` holds the two together.
import type { ThemeFiles } from '@sb/theme-check';

export declare const STARTER: string;
export declare function readThemeFolder(folder: string): ThemeFiles;
export declare function createTheme(folder: string, theme: { slug: string; name: string }): void;
export declare function run(
  args: readonly string[],
  around: {
    readonly print: (line: string) => void;
    readonly fetch: typeof fetch;
    readonly stopped: () => Promise<void>;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): Promise<number>;
export declare function startDev(options: {
  readonly folder: string;
  readonly port: number;
  readonly store: { readonly apiUrl: string; readonly publishableKey: string } | null;
  readonly print: (line: string) => void;
}): Promise<{ readonly url: string; close(): Promise<void> }>;
