// Which legal documents somebody still has to accept (DAT-003; P7.6.4): the current version of each,
// for themselves and for the organizations they own. Any owner accepts for the whole organization.
import { LEGAL_VERSIONS, ORGANIZATION_AGREEMENTS, PERSONAL_AGREEMENTS } from '@sb/contracts';
import type { Uuid } from '@sb/core';

type AgreementDocument =
  (typeof ORGANIZATION_AGREEMENTS)[number] | (typeof PERSONAL_AGREEMENTS)[number];

export interface AgreementKey {
  readonly document: AgreementDocument;
  readonly version: string;
  readonly organizationId: Uuid | null;
}

const same = (one: AgreementKey, other: AgreementKey): boolean =>
  one.document === other.document &&
  one.version === other.version &&
  one.organizationId === other.organizationId;

/** Everything the current texts ask of a person who owns `organizations`. */
function requiredOf(organizations: readonly Uuid[]): readonly AgreementKey[] {
  const of = (document: AgreementDocument, organizationId: Uuid | null): AgreementKey => ({
    document,
    version: LEGAL_VERSIONS[document],
    organizationId,
  });
  return [
    ...PERSONAL_AGREEMENTS.map((document) => of(document, null)),
    ...organizations.flatMap((id) => ORGANIZATION_AGREEMENTS.map((document) => of(document, id))),
  ];
}

export function pendingAgreements(
  ownedOrganizations: readonly Uuid[],
  accepted: readonly AgreementKey[],
): readonly AgreementKey[] {
  return requiredOf(ownedOrganizations).filter((key) => !accepted.some((done) => same(done, key)));
}

/** Why `asked` cannot be accepted by who owns `ownedOrganizations`; `null` when it can. */
export function refusalOf(
  asked: AgreementKey,
  ownedOrganizations: readonly Uuid[],
): 'not_theirs' | 'outdated' | null {
  const required = requiredOf(ownedOrganizations);
  if (required.some((key) => same(key, asked))) return null;
  const isCurrent = LEGAL_VERSIONS[asked.document] === asked.version;
  return isCurrent ? 'not_theirs' : 'outdated';
}
