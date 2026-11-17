import { spawn } from 'node:child_process';

export interface RunOptions {
  /** The complete environment of the program. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Written to the program's standard input; without it, the program shares this terminal's. */
  readonly input?: string;
  /** Collect standard output instead of letting it through to the terminal. */
  readonly capture?: boolean;
}

export interface RunResult {
  readonly code: number;
  /** What the program printed, when `capture` was set; otherwise empty. */
  readonly stdout: string;
}

/** Runs a program directly, without a shell, so arguments need no quoting on any platform. */
export type Runner = (
  command: string,
  args: readonly string[],
  options: RunOptions,
) => Promise<RunResult>;

/** Runs `docker compose` with the project's compose file and settings. */
export type Docker = (
  args: readonly string[],
  options?: Omit<RunOptions, 'env'>,
) => Promise<RunResult>;

export const runProcess: Runner = (command, args, { env, input, capture = false }) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...env },
      stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'],
    });
    let stdout = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout });
    });
    if (input !== undefined) child.stdin?.end(input);
  });
