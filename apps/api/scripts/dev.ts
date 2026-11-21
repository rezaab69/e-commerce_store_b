// `pnpm dev` for the API, run by `turbo run dev`: compiles once, then keeps compiling in watch
// mode and runs the HTTP and the worker process, which Node.js restarts when their code changes.
// Stopping this script stops all three. Node.js runs this file directly.
import { type ChildProcess, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');

function node(args: readonly string[]): ChildProcess {
  return spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
}

const build = node([tsc, '-p', 'tsconfig.build.json']);
const buildExit = await new Promise<number | null>((resolve) => build.on('exit', resolve));
if (buildExit !== 0) process.exit(buildExit ?? 1);

// Each process loads the telemetry preload first, as in production (src/telemetry.ts).
const PRELOAD = ['--enable-source-maps', '--import', './dist/telemetry.js'];

const children = [
  node([tsc, '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput']),
  node(['--watch', ...PRELOAD, 'dist/main.js']),
  node(['--watch', ...PRELOAD, 'dist/worker.js']),
];

function stopAll(): void {
  for (const child of children) child.kill();
}

for (const child of children) {
  child.on('exit', (code) => {
    process.exitCode ??= code ?? 0;
    stopAll();
  });
}
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
