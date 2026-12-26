// Actions that need a recent proof of who is there (P7.5.1; security §5). The API refuses them with
// `reauthentication_required`; the client asks the person once and sends the same request again, so
// that no screen has to know which of its actions these are.
import type { AdminApi } from './api.ts';
import { problemCodeOf, problemMeta } from './errors.ts';

/** What the person has to enter: the code of their app where they have one, else their password. */
export type Proof = 'password' | 'code';

/** Asks for the proof; `true` once the API has accepted it, `false` when the person gave up. */
type AskForProof = (proof: Proof) => Promise<boolean>;

export interface StepUp {
  /** The same client, whose refused calls wait for the proof and are then sent once more. */
  readonly wrap: (api: AdminApi) => AdminApi;
  /** Sets who asks; returns a function that takes it away again. */
  readonly setAsk: (ask: AskForProof) => () => void;
}

export function createStepUp(): StepUp {
  let ask: AskForProof | null = null;
  let asking: Promise<boolean> | null = null;

  // Requests that are refused together are confirmed by one answer.
  const prove = (proof: Proof): Promise<boolean> => {
    if (ask === null) return Promise.resolve(false);
    asking ??= ask(proof).finally(() => {
      asking = null;
    });
    return asking;
  };

  type Call = (...args: unknown[]) => Promise<unknown>;

  return {
    wrap: (api) =>
      new Proxy({} as AdminApi, {
        get(_target, name) {
          const call = Reflect.get(api, name) as Call | undefined;
          if (typeof call !== 'function') return call;
          return async (...args: unknown[]) => {
            try {
              return await call(...args);
            } catch (error) {
              if (problemCodeOf(error) !== 'reauthentication_required') throw error;
              const proof = problemMeta(error, 'method') === 'code' ? 'code' : 'password';
              if (!(await prove(proof))) throw error;
              return await call(...args);
            }
          };
        },
      }),
    setAsk: (next) => {
      ask = next;
      return () => {
        if (ask === next) ask = null;
      };
    },
  };
}
