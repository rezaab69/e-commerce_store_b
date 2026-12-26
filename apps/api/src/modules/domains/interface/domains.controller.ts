// A store's domains in the Admin API (API design §10.1; DOM-002 to DOM-004), behind `domains:manage`.
import { Controller, Inject } from '@nestjs/common';
import {
  createDomain,
  deleteDomain,
  getDomain,
  listDomains,
  makeDomainPrimary,
  type RouteInput,
  type RouteReplyBody,
  verifyDomain,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { CustomDomains, type StoreDomain } from '../application/custom-domains.ts';
import type { EdgeAddress } from '../application/domain-provider.ts';
import { ownershipRecord } from '../application/domain-provider.ts';
import { EdgeAddresses } from './edge-addresses.ts';

type DomainBody = RouteReplyBody<typeof getDomain, 200>;

/** The DNS records that connect `hostname`; none for the free address. */
function recordsOf(
  { hostname, token }: Pick<StoreDomain, 'hostname' | 'token'>,
  edge: EdgeAddress,
): DomainBody['records'] {
  // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the domain has a token; compares with no secret
  if (token === null) return [];
  return [
    { purpose: 'ownership', type: 'TXT', ...ownershipRecord(hostname, token) },
    { purpose: 'routing', type: 'CNAME', name: hostname, value: edge.hostname },
    ...edge.addresses.map((value) => ({
      purpose: 'routing' as const,
      type: value.includes(':') ? ('AAAA' as const) : ('A' as const),
      name: hostname,
      value,
    })),
  ];
}

export function domainBody(domain: StoreDomain, edge: EdgeAddress): DomainBody {
  return {
    id: encodeTypeId(ID_PREFIXES.domain, domain.id),
    hostname: domain.hostname,
    kind: domain.kind,
    isPrimary: domain.isPrimary,
    status: domain.verification,
    certificate: domain.certificate,
    problem: domain.problem,
    records: recordsOf(domain, edge),
    verifiedAt: domain.verifiedAt?.toISOString() ?? null,
    lastCheckedAt: domain.lastCheckedAt?.toISOString() ?? null,
    createdAt: domain.createdAt.toISOString(),
  };
}

function domainIdOf(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.domain, id);
  invariant(decoded.ok, 'The contract allows only domain identifiers');
  return decoded.value;
}

@Controller()
export class DomainsController {
  readonly #domains: CustomDomains;
  readonly #edge: EdgeAddresses;
  readonly #units: UnitOfWork;

  constructor(
    @Inject(CustomDomains) domains: CustomDomains,
    @Inject(EdgeAddresses) edge: EdgeAddresses,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    this.#domains = domains;
    this.#edge = edge;
    this.#units = units;
  }

  @Endpoint(listDomains)
  async listDomains(): Promise<RouteReplyBody<typeof listDomains, 200>> {
    const edge = this.#edge.current();
    return { data: (await this.#domains.list()).map((domain) => domainBody(domain, edge)) };
  }

  @Endpoint(createDomain)
  async createDomain(
    @ContractInput() { body }: RouteInput<typeof createDomain>,
  ): Promise<DomainBody> {
    const { storeId } = this.#units.context;
    return this.#answer(orProblem(await this.#domains.add(storeId, body.hostname)));
  }

  @Endpoint(getDomain)
  async getDomain(@ContractInput() { params }: RouteInput<typeof getDomain>): Promise<DomainBody> {
    const domain = orProblem(await this.#domains.get(domainIdOf(params.domainId)));
    return domainBody(domain, this.#edge.current());
  }

  @Endpoint(deleteDomain)
  async deleteDomain(@ContractInput() { params }: RouteInput<typeof deleteDomain>): Promise<void> {
    const { hostname } = orProblem(await this.#domains.remove(domainIdOf(params.domainId)));
    noteAudit({ hostname });
  }

  @Endpoint(verifyDomain)
  async verifyDomain(
    @ContractInput() { params }: RouteInput<typeof verifyDomain>,
  ): Promise<DomainBody> {
    return this.#answer(orProblem(await this.#domains.check(domainIdOf(params.domainId))));
  }

  @Endpoint(makeDomainPrimary)
  async makeDomainPrimary(
    @ContractInput() { params }: RouteInput<typeof makeDomainPrimary>,
  ): Promise<DomainBody> {
    return this.#answer(orProblem(await this.#domains.makePrimary(domainIdOf(params.domainId))));
  }

  #answer(domain: StoreDomain): DomainBody {
    noteAudit({ hostname: domain.hostname });
    return domainBody(domain, this.#edge.current());
  }
}
