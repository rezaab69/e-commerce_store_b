// Themes that partners send for review (P8.4.4; ADR-028). The files are checked here and never run;
// the review is a person's, in the platform console (`system/console/theme-reviews.ts`).
import {
  type AppError,
  appError,
  type Clock,
  err,
  type IdGenerator,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import type { ThemeFiles, ThemeReport } from '@sb/theme-check';
import type { ThemeManifest } from '@sb/theme-sdk/document';

export interface SubmissionRecord {
  readonly id: Uuid;
  readonly slug: string;
  readonly name: string;
  readonly version: string;
  readonly status: 'waiting' | 'reviewing' | 'accepted' | 'returned' | 'replaced';
  readonly note: string | null;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
}

export interface NewSubmission {
  readonly id: Uuid;
  readonly organizationId: Uuid;
  readonly slug: string;
  readonly name: string;
  readonly version: string;
  readonly manifest: ThemeManifest;
  readonly files: ThemeFiles;
  readonly now: Date;
}

export interface SubmissionRepository {
  /** The manifest of the last version of a theme that was accepted of this organization. */
  acceptedManifest(organizationId: Uuid, slug: string): Promise<ThemeManifest | null>;
  /** Whether another organization has a theme of this name, accepted or under review. */
  isTakenByAnother(organizationId: Uuid, slug: string): Promise<boolean>;
  /** Adds it in place of one of the same name that still waits; `false` when somebody was faster. */
  add(submission: NewSubmission): Promise<boolean>;
  ofOrganization(organizationId: Uuid, limit: number): Promise<readonly SubmissionRecord[]>;
}

export interface SubmissionDependencies {
  readonly submissions: SubmissionRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The partner whose development store this is; `null` for any other store. */
  readonly partnerOf: (storeId: Uuid) => Promise<Uuid | null>;
  /** Whether the platform ships a theme of this name. */
  readonly isShipped: (slug: string) => Promise<boolean>;
  readonly check: (
    files: ThemeFiles,
    previous: ThemeManifest | null,
  ) => Promise<ThemeReport & { readonly errors: Parameters<typeof validationError>[0] }>;
  /** The name a theme gives itself, before it is checked. */
  readonly slugOf: (files: ThemeFiles) => Promise<string | null>;
}

const LISTED = 50;

const DEVELOPMENT_ONLY = appError(
  'forbidden',
  'Submit a theme from a development store of a partner.',
  { meta: { reason: 'development_store_required' } },
);

const NAME_TAKEN = appError('conflict', 'There is a theme of this name. Choose another slug.', {
  meta: { reason: 'theme_name_taken' },
});

export class ThemeSubmissions {
  readonly #deps: SubmissionDependencies;

  constructor(deps: SubmissionDependencies) {
    this.#deps = deps;
  }

  async submit(storeId: Uuid, files: ThemeFiles): Promise<Result<SubmissionRecord, AppError>> {
    const { check, clock, ids, isShipped, partnerOf, slugOf, submissions } = this.#deps;
    const organizationId = await partnerOf(storeId);
    if (organizationId === null) return err(DEVELOPMENT_ONLY);
    const slug = await slugOf(files);
    const accepted =
      slug === null ? null : await submissions.acceptedManifest(organizationId, slug);
    const { errors, theme } = await check(files, accepted);
    if (errors.length > 0 || theme === null) {
      return err(validationError(errors, 'The theme does not pass the check.'));
    }
    const { info, manifest } = theme;
    const isTaken =
      (accepted === null && (await isShipped(info.slug))) ||
      (await submissions.isTakenByAnother(organizationId, info.slug));
    if (isTaken) return err(NAME_TAKEN);
    const now = clock.now();
    const id = ids.next();
    const { version } = manifest;
    const submission = { id, organizationId, ...info, version, manifest, files, now };
    if (!(await submissions.add(submission))) return err(NAME_TAKEN);
    return ok({
      id,
      slug: info.slug,
      name: info.name,
      version,
      status: 'waiting',
      note: null,
      createdAt: now,
      decidedAt: null,
    });
  }

  /** The newest first. */
  list(organizationId: Uuid): Promise<readonly SubmissionRecord[]> {
    return this.#deps.submissions.ofOrganization(organizationId, LISTED);
  }
}
