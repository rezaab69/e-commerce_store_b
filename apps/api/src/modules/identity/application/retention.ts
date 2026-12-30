// Retention of credentials (security §9): the worker deletes, every night, the sessions that ended
// more than 30 days ago, the emailed tokens spent more than a day ago, the sign-ins of more than 90
// days ago and the browsers not used for 180. Accounts themselves and
// their audit entries follow their own retention.
import { retentionCutoffs } from '../domain/sessions.ts';
import type { IdentityDependencies } from './ports.ts';

export interface DeletedCredentials {
  readonly sessions: number;
  readonly tokens: number;
  readonly signIns: number;
  readonly devices: number;
  readonly passkeyChallenges: number;
}

export class DeleteSpentCredentials {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  execute(): Promise<DeletedCredentials> {
    const now = this.#deps.clock.now();
    const cutoffs = retentionCutoffs(now);
    return this.#deps.store.transaction(async (repositories) => {
      const { sessions, tokens, signIns, devices, passkeys } = repositories;
      return {
        sessions: await sessions.deleteEndedBefore(cutoffs.sessionsEndedBefore),
        tokens: await tokens.deleteSpentBefore(cutoffs.tokensSpentBefore),
        signIns: await signIns.deleteBefore(cutoffs.signInsBefore),
        devices: await devices.forgetSeenBefore(cutoffs.devicesSeenBefore),
        passkeyChallenges: await passkeys.deleteChallengesBefore(now),
      };
    });
  }
}
