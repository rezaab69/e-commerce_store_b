import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { DomainChecks } from '../application/domain-checks.ts';
import { domainChecksJob } from '../infrastructure/domain-jobs.ts';

/** Looks at the DNS records and certificates of the domains that are due (P5.7.2, P5.7.4). */
export class DomainChecksProcessor implements JobProcessor<typeof domainChecksJob> {
  readonly job = domainChecksJob;
  readonly #checks: Pick<DomainChecks, 'run'>;

  constructor(checks: Pick<DomainChecks, 'run'>) {
    this.#checks = checks;
  }

  process(): Promise<{ readonly checked: number }> {
    return this.#checks.run();
  }
}
