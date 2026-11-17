import { Controller, Inject } from '@nestjs/common';
import { getHealth, getReadiness, getVersion, type RouteReplyBody } from '@sb/contracts';

import { Endpoint, type Reply, reply } from '../http/endpoint.ts';
import { VERSION_INFO } from '../tokens.ts';
import type { VersionInfo } from '../version.ts';
import { ReadinessService } from './readiness.ts';

@Controller()
export class HealthController {
  readonly #readiness: ReadinessService;
  readonly #version: VersionInfo;

  constructor(readiness: ReadinessService, @Inject(VERSION_INFO) version: VersionInfo) {
    this.#readiness = readiness;
    this.#version = version;
  }

  @Endpoint(getHealth)
  getHealth(): RouteReplyBody<typeof getHealth, 200> {
    return { status: 'ok' };
  }

  @Endpoint(getReadiness)
  async getReadiness(): Promise<RouteReplyBody<typeof getReadiness, 200> | Reply> {
    const { httpStatus, readiness } = await this.#readiness.check();
    return httpStatus === 200 ? readiness : reply(getReadiness, 503, readiness);
  }

  @Endpoint(getVersion)
  getVersion(): RouteReplyBody<typeof getVersion, 200> {
    return this.#version;
  }
}
