import { EnvValidationError, validateEnv } from '@sb/config/env';
import { describe, expect, it } from 'vitest';
import { type Dependencies, USAGE, main } from './commands.ts';
import { type InfraEnv, infraEnvSchema, toComposeVariables } from './env.ts';
import type { RunOptions, RunResult, Runner } from './process.ts';
import { SEARCH_KEY } from './search.ts';
import { SERVICES } from './status.ts';

const config = validateEnv(infraEnvSchema, {});
const COMPOSE = 'docker compose --file compose.yaml';

function psOutput(health: (service: string) => string = () => 'healthy'): string {
  return SERVICES.map((service) =>
    JSON.stringify({ Service: service, State: 'running', Health: health(service) }),
  ).join('\n');
}

interface Options {
  /** Results by compose subcommand (`up`, `exec`, `ps`, `down`, ...). */
  readonly results?: Readonly<Record<string, RunResult>>;
  readonly docker?: 'running' | 'stopped' | 'missing';
  readonly readConfig?: () => InfraEnv;
}

function harness(options: Options = {}): {
  deps: Dependencies;
  printed: string[];
  commands: string[];
  runOptions: RunOptions[];
  destroyed: () => number;
} {
  const printed: string[] = [];
  const commands: string[] = [];
  const runOptions: RunOptions[] = [];
  let destroyed = 0;
  const run: Runner = (command, args, runOpts) => {
    commands.push([command, ...args].join(' '));
    runOptions.push(runOpts);
    if (args[0] === 'info') {
      if (options.docker === 'missing') return Promise.reject(new Error('spawn docker ENOENT'));
      return Promise.resolve({ code: options.docker === 'stopped' ? 1 : 0, stdout: '29.9.3\n' });
    }
    const subcommand = args[3] ?? '';
    const scripted = options.results?.[subcommand];
    if (scripted !== undefined) return Promise.resolve(scripted);
    if (subcommand === 'ps') return Promise.resolve({ code: 0, stdout: psOutput() });
    if (subcommand === 'exec') {
      return Promise.resolve({ code: 0, stdout: 'database storebuilder; roles ...\n' });
    }
    return Promise.resolve({ code: 0, stdout: '' });
  };
  const fetchFn = (): Promise<Response> =>
    Promise.resolve(
      new Response(
        JSON.stringify({ ...SEARCH_KEY, key: 'derived-key', actions: [...SEARCH_KEY.actions] }),
        { status: 200 },
      ),
    );
  const storage = {
    send: () => Promise.resolve({}),
    destroy: () => {
      destroyed += 1;
    },
  };
  const deps: Dependencies = {
    composeFile: 'compose.yaml',
    envFile: '.env',
    bootstrapSqlFile: 'bootstrap.sql',
    run,
    fetch: fetchFn,
    storageClient: () => storage,
    readConfig: options.readConfig ?? (() => config),
    composeEnvironment: (c) => ({ ...toComposeVariables(c), PATH: '/usr/bin' }),
    readText: () => 'SELECT 1;',
    print: (text) => {
      printed.push(text);
    },
  };
  return { deps, printed, commands, runOptions, destroyed: () => destroyed };
}

describe('main', () => {
  it('prints the usage for no command or help', async () => {
    for (const argv of [[], ['help'], ['--help']]) {
      const { deps, printed, commands } = harness();
      expect(await main(argv, deps)).toBe(0);
      expect(printed).toEqual([USAGE]);
      expect(commands).toEqual([]);
    }
  });

  it('rejects an unknown command, and arguments to commands that take none', async () => {
    for (const argv of [['start'], ['status', 'postgres']]) {
      const { deps, printed, commands } = harness();
      expect(await main(argv, deps)).toBe(2);
      expect(printed[0]).toBe(`Unknown command: ${argv.join(' ')}\n\n${USAGE}`);
      expect(commands).toEqual([]);
    }
  });

  it('refuses to run with an invalid configuration, before touching Docker', async () => {
    const { deps, printed, commands } = harness({
      readConfig: () => {
        throw new EnvValidationError([
          { variable: 'SB_POSTGRES_PORT', message: 'must be a whole number from 1 to 65535' },
        ]);
      },
    });
    expect(await main(['up'], deps)).toBe(1);
    expect(printed[0]).toContain('SB_POSTGRES_PORT: must be a whole number from 1 to 65535');
    expect(printed[0]).toContain('.env.example lists every setting');
    expect(commands).toEqual([]);
  });

  it('explains when Docker is not running or not installed', async () => {
    for (const docker of ['stopped', 'missing'] as const) {
      const { deps, printed, commands } = harness({ docker });
      expect(await main(['up'], deps)).toBe(1);
      expect(printed).toEqual([expect.stringContaining('Docker is not running')]);
      expect(commands).toEqual(['docker info --format {{.ServerVersion}}']);
    }
  });

  it('reports an unexpected failure with the command that failed', async () => {
    const { deps, printed } = harness({
      readConfig: () => {
        throw new Error('disk on fire');
      },
    });
    expect(await main(['status'], deps)).toBe(1);
    expect(printed).toEqual(['pnpm infra:status failed: disk on fire']);
  });
});

describe('up', () => {
  it('starts and waits for the services, bootstraps them, then reports every one healthy', async () => {
    const { deps, printed, commands, runOptions, destroyed } = harness();
    expect(await main(['up'], deps)).toBe(0);
    expect(commands).toEqual([
      'docker info --format {{.ServerVersion}}',
      `${COMPOSE} up --detach --wait --wait-timeout 300`,
      `${COMPOSE} exec -T postgres psql --no-psqlrc --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 --username=postgres --dbname=postgres --file=-`,
      `${COMPOSE} ps --all --format json`,
    ]);
    for (const options of runOptions) {
      expect(options.env).toMatchObject({ SB_POSTGRES_PORT: '5432' });
    }
    const output = printed.join('\n');
    expect(output).toContain('  postgres     database storebuilder; roles ...');
    expect(output).toContain(
      '  storage      bucket storebuilder-media; browser uploads allowed from http://localhost:5173',
    );
    expect(output).toContain(
      '  meilisearch  application key unchanged: MEILISEARCH_API_KEY=derived-key',
    );
    expect(output).toContain('ok    postgres    running, healthy');
    expect(destroyed()).toBe(1);
  });

  it('skips the bootstrap and shows the status when a service does not become healthy', async () => {
    const { deps, printed, commands } = harness({ results: { up: { code: 1, stdout: '' } } });
    expect(await main(['up'], deps)).toBe(1);
    expect(commands.some((command) => command.includes(' exec '))).toBe(false);
    expect(printed.join('\n')).toContain('Services');
  });

  it('fails when the bootstrap fails, and still closes the storage client', async () => {
    const { deps, printed, destroyed } = harness({ results: { exec: { code: 3, stdout: '' } } });
    expect(await main(['up'], deps)).toBe(1);
    expect(printed.at(-1)).toBe(
      'pnpm infra:up failed: psql exited with code 3; its messages are above',
    );
    expect(destroyed()).toBe(1);
  });
});

describe('status', () => {
  it('fails while any service is unhealthy', async () => {
    const stdout = psOutput((service) => (service === 'meilisearch' ? 'starting' : 'healthy'));
    const { deps, printed } = harness({ results: { ps: { code: 0, stdout } } });
    expect(await main(['status'], deps)).toBe(1);
    expect(printed.join('\n')).toContain('FAIL  meilisearch running, starting');
    expect(printed.at(-1)).toBe(
      'Not every service is healthy; pnpm infra:logs <service> shows why.',
    );
  });

  it('fails when Docker Compose cannot list the containers', async () => {
    const { deps, printed } = harness({ results: { ps: { code: 14, stdout: '' } } });
    expect(await main(['status'], deps)).toBe(1);
    expect(printed).toEqual(['pnpm infra:status failed: docker compose ps exited with code 14']);
  });
});

describe('down, reset, logs and bootstrap', () => {
  it('down stops the services and keeps their data', async () => {
    const { deps, commands } = harness();
    expect(await main(['down'], deps)).toBe(0);
    expect(commands.at(-1)).toBe(`${COMPOSE} down`);
  });

  it('reset deletes the volumes, then starts again', async () => {
    const { deps, commands } = harness();
    expect(await main(['reset'], deps)).toBe(0);
    expect(commands.slice(1, 3)).toEqual([
      `${COMPOSE} down --volumes --remove-orphans`,
      `${COMPOSE} up --detach --wait --wait-timeout 300`,
    ]);
  });

  it('reset stops when deleting fails', async () => {
    const { deps, commands } = harness({ results: { down: { code: 5, stdout: '' } } });
    expect(await main(['reset'], deps)).toBe(5);
    expect(commands.at(-1)).toBe(`${COMPOSE} down --volumes --remove-orphans`);
  });

  it('logs follows the services named', async () => {
    const { deps, commands } = harness();
    expect(await main(['logs', 'postgres', 'valkey'], deps)).toBe(0);
    expect(commands.at(-1)).toBe(`${COMPOSE} logs --follow --tail=100 postgres valkey`);
  });

  it('bootstrap runs only the bootstrap', async () => {
    const { deps, commands, printed } = harness();
    expect(await main(['bootstrap'], deps)).toBe(0);
    expect(commands.some((command) => command.includes(' ps '))).toBe(false);
    expect(printed[0]?.startsWith('Bootstrap\n')).toBe(true);
  });
});
