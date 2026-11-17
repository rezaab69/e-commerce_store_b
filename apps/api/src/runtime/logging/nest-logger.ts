import type { LoggerService } from '@nestjs/common';
import type { Level, Logger } from 'pino';

/**
 * Writes NestJS's own messages (start-up, route mapping, lifecycle) through pino, so the process
 * has one log format. Nest passes the context name as the last argument, and the stack trace
 * before it for errors.
 */
export class NestPinoLogger implements LoggerService {
  readonly #logger: Logger;

  constructor(logger: Logger) {
    this.#logger = logger.child({ event: 'nest' });
  }

  log(message: unknown, ...params: unknown[]): void {
    this.#write('info', message, params);
  }

  error(message: unknown, ...params: unknown[]): void {
    this.#write('error', message, params);
  }

  warn(message: unknown, ...params: unknown[]): void {
    this.#write('warn', message, params);
  }

  debug(message: unknown, ...params: unknown[]): void {
    this.#write('debug', message, params);
  }

  verbose(message: unknown, ...params: unknown[]): void {
    this.#write('trace', message, params);
  }

  fatal(message: unknown, ...params: unknown[]): void {
    this.#write('fatal', message, params);
  }

  #write(level: Level, message: unknown, params: readonly unknown[]): void {
    const rest = [...params];
    const fields: Record<string, unknown> = {};
    if (typeof rest.at(-1) === 'string') fields.context = rest.pop();
    if (level === 'error' && typeof rest.at(-1) === 'string') fields.stack = rest.pop();
    for (const param of rest) {
      if (typeof param === 'object' && param !== null && !Array.isArray(param)) {
        Object.assign(fields, param);
      }
    }
    if (message instanceof Error) {
      this.#logger[level]({ ...fields, err: message }, message.message);
    } else if (typeof message === 'string') {
      this.#logger[level](fields, message);
    } else {
      this.#logger[level]({ ...fields, value: message });
    }
  }
}
