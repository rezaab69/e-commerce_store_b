// `pnpm dev` for the API, run by `turbo run dev`: compiles in watch mode and, once the first
// compilation is done, runs the HTTP and the worker process, which Node.js restarts when their
// code changes. Stopping this script stops all three. Node.js runs this file directly.
//
// The processes start only after the compiler's first pass: a separate build before the watcher
// would have the watcher rewrite every file once more, which restarted both processes a few
// seconds after the API first answered.
import { type ChildProcess, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');

/** The compiler's report at the end of each pass in watch mode. */
const PASS_DONE = /Found (\d+) errors?\. Watching for file changes\./u;

function node(args: readonly string[], piped = false): ChildProcess {
  return spawn(process.execPath, args, {
    cwd: root,
    stdio: piped ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  });
}

const children: ChildProcess[] = [];

function stopAll(): void {
  for (const child of children) child.kill();
}

function supervise(child: ChildProcess): ChildProcess {
  children.push(child);
  child.on('exit', (code) => {
    process.exitCode ??= code ?? 0;
    stopAll();
  });
  return child;
}

process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);

const compiler = supervise(
  node([tsc, '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'], true),
);

// The first pass decides: without errors the processes start; with errors the script stops, as
// there is no code to run.
const firstErrors = await new Promise<number>((resolve) => {
  let pending = '';
  compiler.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    process.stdout.write(text);
    pending += text;
    const done = PASS_DONE.exec(pending);
    if (done !== null) {
      pending = '';
      resolve(Number(done[1]));
    }
  });
});

if (firstErrors > 0) {
  process.exitCode = 1;
  stopAll();
} else {
  // Each process loads the telemetry preload first, as in production (src/telemetry.ts).
  const PRELOAD = ['--enable-source-maps', '--import', './dist/telemetry.js'];
  supervise(node(['--watch', ...PRELOAD, 'dist/main.js']));
  supervise(node(['--watch', ...PRELOAD, 'dist/worker.js']));
}
