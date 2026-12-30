// How the programs of merchants are let into a store (ADR-026, ADR-027). The tenant interceptor's
// `StoreAccess` is the tenancy module's, which the apps module builds on; so the tenancy module asks
// this registry, and the apps module registers with it.
import type { Permission } from '@sb/contracts';
import { type AppError, invariant, type Result, type Uuid } from '@sb/core';

export interface AdmittedProgram {
  /** What the audit log names: the API token, or the installation of an app. */
  readonly tokenId: Uuid;
  readonly permissions: ReadonlySet<Permission>;
}

export interface ProgramAdmission {
  /** `unauthenticated` for a token that does not work in the store. */
  admit(storeId: Uuid, token: string): Promise<Result<AdmittedProgram, AppError>>;
}

export class ProgramAccess implements ProgramAdmission {
  #admission: ProgramAdmission | undefined;

  register(admission: ProgramAdmission): void {
    invariant(this.#admission === undefined, 'Programs are admitted in one place');
    this.#admission = admission;
  }

  admit(storeId: Uuid, token: string): Promise<Result<AdmittedProgram, AppError>> {
    invariant(this.#admission !== undefined, 'Programs need the apps module');
    return this.#admission.admit(storeId, token);
  }
}
