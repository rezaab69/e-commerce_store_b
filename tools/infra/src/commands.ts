import { EnvValidationError } from '@sb/config/env';
import type { InfraEnv } from './env.ts';
import { bootstrapPostgres } from './postgres.ts';
import type { Docker, Runner } from './process.ts';
import { bootstrapSearch } from './search.ts';
import { activeServices, parseComposePs, serviceAddresses, statusReport } from './status.ts';
import { type StorageClient, bootstrapStorage } from './storage.ts';

export const USAGE = [
  'Usage: pnpm infra:<command>',
  '',
  'Commands:',
  '  up         Start the services, wait until every one is healthy, run the bootstrap, report',
  '  down       Stop the services; their data is kept',
  '  reset      Delete the data of every service, then start again as with up',
  '  logs       Follow the logs of every service, or of those named: pnpm infra:logs postgres',
  '  bootstrap  Run the idempotent bootstrap against the running services',
  '  status     Report the state and health of every service',
  '',
  'The settings and their defaults are in .env.example; override them in .env or in the shell.',
].join('\n');

const DOCKER_NOT_RUNNING =
  'Docker is not running. Start Docker Desktop (Windows, macOS) or the Docker service (Linux), then run the command again.';

/** Everything the commands touch outside this module, so that tests can replace it. */
export interface Dependencies {
  readonly composeFile: string;
  readonly envFile: string;
  readonly bootstrapSqlFile: string;
  readonly run: Runner;
  readonly fetch: typeof fetch;
  readonly storageClient: (config: InfraEnv) => StorageClient & { destroy(): void };
  readonly readConfig: (envFile: string) => InfraEnv;
  readonly composeEnvironment: (config: InfraEnv) => Readonly<Record<string, string | undefined>>;
  readonly readText: (path: string) => string;
  readonly print: (text: string) => void;
}

interface Context {
  readonly deps: Dependencies;
  readonly config: InfraEnv;
  readonly docker: Docker;
}

const COMMANDS = ['up', 'down', 'reset', 'logs', 'bootstrap', 'status'] as const;
type Command = (typeof COMMANDS)[number];

type Handler = (context: Context, args: readonly string[]) => Promise<number>;

const HANDLERS: Readonly<Record<Command, Handler>> = {
  up,
  down: async ({ docker }) => (await docker(['down'])).code,
  reset,
  logs: async ({ docker }, services) =>
    (await docker(['logs', '--follow', '--tail=100', ...services])).code,
  bootstrap: async (context) => {
    await bootstrap(context);
    return 0;
  },
  status,
};

function isCommand(name: string): name is Command {
  return (COMMANDS as readonly string[]).includes(name);
}

/** Runs one infra command and returns the process exit code. */
export async function main(argv: readonly string[], deps: Dependencies): Promise<number> {
  const [command, ...args] = argv;
  if (command === undefined || command === 'help' || command === '--help') {
    deps.print(USAGE);
    return 0;
  }
  if (!isCommand(command) || (command !== 'logs' && args.length > 0)) {
    deps.print(`Unknown command: ${argv.join(' ')}\n\n${USAGE}`);
    return 2;
  }
  try {
    const config = deps.readConfig(deps.envFile);
    const env = deps.composeEnvironment(config);
    if (!(await dockerIsRunning(deps.run, env))) {
      deps.print(DOCKER_NOT_RUNNING);
      return 1;
    }
    const docker: Docker = (dockerArgs, options) =>
      deps.run('docker', ['compose', '--file', deps.composeFile, ...dockerArgs], {
        ...options,
        env,
      });
    return await HANDLERS[command]({ deps, config, docker }, args);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      deps.print(
        `${error.message}\n\nFix them in .env or in the shell; .env.example lists every setting.`,
      );
    } else {
      const reason = error instanceof Error ? error.message : String(error);
      deps.print(`pnpm infra:${command} failed: ${reason}`);
    }
    return 1;
  }
}

async function dockerIsRunning(
  run: Runner,
  env: Readonly<Record<string, string | undefined>>,
): Promise<boolean> {
  try {
    const result = await run('docker', ['info', '--format', '{{.ServerVersion}}'], {
      env,
      capture: true,
    });
    return result.code === 0;
  } catch {
    return false;
  }
}

async function up(context: Context): Promise<number> {
  context.deps.print('Starting the local services and waiting until every one is healthy...');
  const started = await context.docker(['up', '--detach', '--wait', '--wait-timeout', '300']);
  if (started.code !== 0) {
    await status(context);
    return started.code;
  }
  await bootstrap(context);
  return status(context);
}

async function reset(context: Context): Promise<number> {
  context.deps.print('Deleting the containers and the data of every local service...');
  const removed = await context.docker(['down', '--volumes', '--remove-orphans']);
  return removed.code === 0 ? up(context) : removed.code;
}

async function bootstrap({ deps, config, docker }: Context): Promise<void> {
  const storage = deps.storageClient(config);
  try {
    const [postgres, bucket, search] = await Promise.all([
      bootstrapPostgres(docker, config, deps.readText(deps.bootstrapSqlFile)),
      bootstrapStorage(storage, config),
      bootstrapSearch(
        deps.fetch,
        `http://localhost:${config.SB_MEILISEARCH_PORT}`,
        config.SB_MEILISEARCH_MASTER_KEY,
      ),
    ]);
    deps.print(
      [
        'Bootstrap',
        `  postgres     ${postgres}`,
        `  storage      ${bucket}`,
        `  meilisearch  application key ${search.outcome}: MEILISEARCH_API_KEY=${search.key}`,
      ].join('\n'),
    );
  } finally {
    storage.destroy();
  }
}

async function status({ deps, config, docker }: Context): Promise<number> {
  const result = await docker(['ps', '--all', '--format', 'json'], { capture: true });
  if (result.code !== 0) throw new Error(`docker compose ps exited with code ${result.code}`);
  const report = statusReport(
    parseComposePs(result.stdout),
    serviceAddresses(config),
    activeServices(config),
  );
  deps.print(['Services', ...report.lines.map((line) => `  ${line}`)].join('\n'));
  if (report.healthy) return 0;
  deps.print('Not every service is healthy; pnpm infra:logs <service> shows why.');
  return 1;
}
