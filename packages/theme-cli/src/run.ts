// The commands of `sb-theme` (THM-016), apart from the process they run in.
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { submissionOf } from '@sb/theme-check';

import { checkFolder, type FolderReport, manifestOfFolder } from './check.ts';
import { startDev } from './dev.ts';
import { readThemeFolder } from './folder.ts';
import { createTheme, slugOf } from './starter.ts';
import { sendTheme } from './submit.ts';

export const USAGE = `Usage: sb-theme <command> [folder] [options]

  init <folder>   Starts a theme from the starter        --name "My theme"
  dev             Shows the theme in a browser           --port 4600
                  with the data of a store               --api <url> --key <publishable key>
  manifest        Writes manifest.json from the code
  check           Checks what the platform will check
  package         Writes the theme into one file to send
  submit          Sends the theme for review             --api <url> --store <store id>

\`submit\` reads an API token of your development store, which may change themes, from
SB_API_TOKEN; --api can be SB_API_URL and --store SB_STORE_ID.
`;

export interface Surroundings {
  readonly print: (line: string) => void;
  readonly fetch: typeof fetch;
  /** Resolves when the developer stops the preview. */
  readonly stopped: () => Promise<void>;
  /** The settings of the shell. A token is read from there only, so it is in no history. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

function reportOf({ problems, theme }: FolderReport, print: Surroundings['print']): boolean {
  for (const problem of problems) print(problem);
  print(
    problems.length === 0
      ? `${theme?.info.name ?? 'The theme'} ${theme?.manifest.version ?? ''} passes the check.`
      : `${String(problems.length)} to put right.`,
  );
  return problems.length === 0;
}

export async function run(args: readonly string[], around: Surroundings): Promise<number> {
  const { print } = around;
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      port: { type: 'string', default: '4600' },
      api: { type: 'string' },
      key: { type: 'string' },
      store: { type: 'string' },
    },
  });
  const [command, folder = '.'] = positionals;
  const apiUrl = values.api ?? around.env.SB_API_URL;
  switch (command) {
    case 'init': {
      const name = values.name ?? resolve(folder).split(/[\\/]/).at(-1) ?? '';
      const slug = slugOf(name);
      if (positionals.length < 2 || slug === null) {
        print('Name a new folder, and the theme in Latin letters: sb-theme init aurora');
        return 2;
      }
      createTheme(folder, { slug, name });
      print(`${name} is in ${resolve(folder)}. Next: install its packages, then sb-theme dev.`);
      return 0;
    }
    case 'dev': {
      const { key } = values;
      if (apiUrl === undefined && key !== undefined) {
        print('To show the data of a store, give both --api and --key.');
        return 2;
      }
      const store =
        apiUrl === undefined || key === undefined ? null : { apiUrl, publishableKey: key };
      const server = await startDev({ folder, port: Number(values.port), store, print });
      print(`${server.url}  Stop it with Ctrl+C.`);
      await around.stopped();
      await server.close();
      return 0;
    }
    case 'manifest':
      writeFileSync(join(folder, 'manifest.json'), await manifestOfFolder(folder));
      print('Wrote manifest.json.');
      return 0;
    case 'check':
      return reportOf(await checkFolder(folder), print) ? 0 : 1;
    case 'package': {
      const report = await checkFolder(folder);
      if (!reportOf(report, print) || report.theme === null) return 1;
      const { info, manifest } = report.theme;
      const file = join(folder, `${info.slug}-${manifest.version}.sbtheme.json`);
      writeFileSync(file, submissionOf(readThemeFolder(folder)));
      print(`Wrote ${file}.`);
      return 0;
    }
    case 'submit': {
      const storeId = values.store ?? around.env.SB_STORE_ID;
      const token = around.env.SB_API_TOKEN;
      if (apiUrl === undefined || storeId === undefined || token === undefined) {
        print(
          'Give --api and --store, and an API token of your development store in SB_API_TOKEN.',
        );
        return 2;
      }
      if (!reportOf(await checkFolder(folder), print)) return 1;
      const submission = submissionOf(readThemeFolder(folder));
      const { ok, lines } = await sendTheme({ apiUrl, storeId, token, submission }, around.fetch);
      for (const line of lines) print(line);
      return ok ? 0 : 1;
    }
    case undefined:
    default:
      print(USAGE);
      return 2;
  }
}
