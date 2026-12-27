import { LEGAL_VERSIONS } from '@sb/contracts';
import { createUuidV7Generator } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type AgreementKey, pendingAgreements, refusalOf } from './pending-agreements.ts';

const ids = createUuidV7Generator();
const mine = ids.next();
const terms: AgreementKey = {
  document: 'terms',
  version: LEGAL_VERSIONS.terms,
  organizationId: null,
};
const dpa: AgreementKey = { document: 'dpa', version: LEGAL_VERSIONS.dpa, organizationId: mine };

describe('what somebody still has to accept (DAT-003)', () => {
  it('is the terms and the privacy policy, and for each organization they own its agreement', () => {
    const documents = (owned: readonly (typeof mine)[], accepted: readonly AgreementKey[]) =>
      pendingAgreements(owned, accepted).map(({ document }) => document);
    expect(documents([], [])).toEqual(['terms', 'privacy']);
    expect(documents([mine], [])).toEqual(['terms', 'privacy', 'dpa']);
    expect(documents([mine], [terms, dpa])).toEqual(['privacy']);
  });

  it('is asked for again once the text has a new version, and for another organization', () => {
    expect(pendingAgreements([], [{ ...terms, version: '2020-01-01' }])).toContainEqual(terms);
    expect(pendingAgreements([mine], [{ ...dpa, organizationId: ids.next() }])).toContainEqual(dpa);
  });

  it('cannot be an old text, nor in the name of an organization of somebody else', () => {
    expect(refusalOf(terms, [])).toBeNull();
    expect(refusalOf(dpa, [mine])).toBeNull();
    expect(refusalOf(dpa, [])).toBe('not_theirs');
    expect(refusalOf({ ...dpa, organizationId: null }, [mine])).toBe('not_theirs');
    expect(refusalOf({ ...terms, organizationId: mine }, [mine])).toBe('not_theirs');
    expect(refusalOf({ ...terms, version: '2020-01-01' }, [])).toBe('outdated');
  });
});
