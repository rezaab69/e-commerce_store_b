import { z } from 'zod';
import type { InfraEnv } from './env.ts';

/** The services of infra/docker/compose.yaml that always run, in the order they are reported. */
export const SERVICES = [
  'postgres',
  'valkey',
  'meilisearch',
  'storage',
  'imgproxy',
  'mailpit',
] as const;

/** The optional collector and trace viewer, run with `SB_TELEMETRY=true` (P0.7.5). */
export const TELEMETRY_SERVICE = 'telemetry';

export type Service = (typeof SERVICES)[number] | typeof TELEMETRY_SERVICE;

/** The services a configuration runs, in the order they are reported. */
export function activeServices(config: InfraEnv): readonly Service[] {
  return config.SB_TELEMETRY ? [...SERVICES, TELEMETRY_SERVICE] : SERVICES;
}

export interface ContainerState {
  readonly service: string;
  /** `running`, `exited`, `created` and so on. */
  readonly state: string;
  /** `healthy`, `unhealthy`, `starting`, or empty when the container has no health check. */
  readonly health: string;
}

const containerSchema = z.object({
  Service: z.string(),
  State: z.string(),
  Health: z.string().default(''),
});

/** Parses `docker compose ps --format json`: one object per line, or one array. */
export function parseComposePs(output: string): ContainerState[] {
  const text = output.trim();
  if (text === '') return [];
  const parsed: unknown = text.startsWith('[')
    ? JSON.parse(text)
    : text.split(/\r?\n/).map((line): unknown => JSON.parse(line));
  return z
    .array(containerSchema)
    .parse(parsed)
    .map((container) => ({
      service: container.Service,
      state: container.State,
      health: container.Health,
    }));
}

/** Where each service can be reached from this machine. */
export function serviceAddresses(config: InfraEnv): Readonly<Record<Service, string>> {
  const http = (port: number): string => `http://localhost:${port}`;
  return {
    postgres: `postgres://localhost:${config.SB_POSTGRES_PORT}/${config.SB_POSTGRES_DB}`,
    valkey: `redis://localhost:${config.SB_VALKEY_PORT}`,
    meilisearch: http(config.SB_MEILISEARCH_PORT),
    storage: `${http(config.SB_STORAGE_PORT)} (console ${http(config.SB_STORAGE_CONSOLE_PORT)})`,
    imgproxy: http(config.SB_IMGPROXY_PORT),
    mailpit: `${http(config.SB_MAILPIT_UI_PORT)} (SMTP localhost:${config.SB_MAILPIT_SMTP_PORT})`,
    telemetry: `${http(config.SB_TELEMETRY_UI_PORT)} (OTLP ${http(config.SB_TELEMETRY_OTLP_PORT)}, metrics ${http(config.SB_TELEMETRY_METRICS_PORT)}/metrics)`,
  };
}

export interface StatusReport {
  /** Every service is running and passes its health check. */
  readonly healthy: boolean;
  readonly lines: readonly string[];
}

export function statusReport(
  containers: readonly ContainerState[],
  addresses: Readonly<Record<Service, string>>,
  services: readonly Service[] = SERVICES,
): StatusReport {
  const rows = services.map((service) => {
    const container = containers.find((candidate) => candidate.service === service);
    const ok = container?.state === 'running' && container.health === 'healthy';
    const condition =
      container === undefined
        ? 'not created'
        : `${container.state}, ${container.health === '' ? 'no health check' : container.health}`;
    const mark = ok ? 'ok  ' : 'FAIL';
    return {
      ok,
      line: `${mark}  ${service.padEnd(12)}${condition.padEnd(26)}${addresses[service]}`,
    };
  });
  return { healthy: rows.every((row) => row.ok), lines: rows.map((row) => row.line) };
}
