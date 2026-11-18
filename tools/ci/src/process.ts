import { spawnSync } from 'node:child_process';

export interface RunResult {
  readonly code: number;
  /** What the program printed, when `capture` was set; otherwise empty. */
  readonly stdout: string;
}

export interface RunOptions {
  readonly cwd?: string;
  /** Collect standard output instead of letting it through to the terminal. */
  readonly capture?: boolean;
}

/** Runs a program directly, without a shell, so arguments need no quoting on any platform. */
export function run(command: string, args: readonly string[], options: RunOptions = {}): RunResult {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: 'utf8',
    // pnpm licenses list --json describes every installed package.
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['inherit', options.capture === true ? 'pipe' : 'inherit', 'inherit'],
  });
  if (result.error !== undefined) throw result.error;
  // Standard output is null at run time unless it was piped, whatever the types say.
  return { code: result.status ?? 1, stdout: options.capture === true ? result.stdout : '' };
}
