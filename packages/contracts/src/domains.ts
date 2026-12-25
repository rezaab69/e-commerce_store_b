// A store's domains in the Admin API (API design §10.1; DOM-001 to DOM-004): its free address, and the
// domains the merchant connects by creating two DNS records. The platform looks for the records by
// itself; the answer says what is still missing.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Domains'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const DomainId = typeIdSchema('domain');

/** What keeps a domain from serving the store, that the merchant can put right. */
export const DOMAIN_PROBLEMS = [
  'dns_unavailable',
  'ownership_missing',
  'ownership_mismatch',
  'taken',
  'not_routed',
  'certificate',
] as const;

const DnsRecord = z
  .object({
    purpose: z.enum(['ownership', 'routing']),
    type: z.enum(['TXT', 'CNAME', 'A', 'AAAA']),
    name: z.string(),
    value: z.string(),
  })
  .meta({ id: 'DnsRecord' });

export const Domain = z
  .object({
    id: DomainId,
    hostname: z.string().meta({
      description: 'In the form DNS uses: international names in their ASCII form.',
    }),
    kind: z.enum(['platform', 'custom']).meta({
      description: '`platform`: the free address, which always stays.',
    }),
    isPrimary: z.boolean().meta({
      description: 'The store is served here; its other hostnames redirect to it permanently.',
    }),
    status: z.enum(['pending', 'verified', 'failed']).meta({
      description: 'Whether ownership is proven. `failed`: no longer looked at, until asked.',
    }),
    certificate: z.enum(['pending', 'active', 'failed']),
    problem: z.enum(DOMAIN_PROBLEMS).nullable(),
    records: z.array(DnsRecord).meta({
      description:
        'What to create where the domain is managed: the `ownership` record, and either the ' +
        '`CNAME` record or, for a domain itself, the `A` and `AAAA` records.',
    }),
    verifiedAt: Timestamp.nullable(),
    lastCheckedAt: Timestamp.nullable(),
    createdAt: Timestamp,
  })
  .meta({ id: 'Domain', description: 'A hostname of a store (DOM-002).' });

export const CreateDomainRequest = z
  .strictObject({
    hostname: z.string().trim().min(1).max(300).meta({
      description: 'A domain name, such as `www.brand.com`; an address is taken for its hostname.',
    }),
  })
  .meta({ id: 'CreateDomainRequest' });

const storeParams = z.object({ storeId: StoreId });
const domainParams = storeParams.extend({ domainId: DomainId });
const DOMAINS_PATH = '/admin/v1/stores/{storeId}/domains';
const refusals = { 401: Problem, 403: Problem, 404: Problem };
const permission = 'domains:manage';

export const listDomains = defineRoute({
  operationId: 'listDomains',
  surface: 'admin',
  method: 'GET',
  path: DOMAINS_PATH,
  summary: 'List domains',
  description: 'The free address first, then in the order they were added.',
  tags,
  permission,
  params: storeParams,
  responses: { 200: z.object({ data: z.array(Domain) }).meta({ id: 'DomainList' }), ...refusals },
});

export const createDomain = defineRoute({
  operationId: 'createDomain',
  surface: 'admin',
  method: 'POST',
  path: DOMAINS_PATH,
  summary: 'Add a domain',
  description:
    'Answers with the DNS records to create. 409 when the domain serves another store, or is ' +
    'this store’s already.',
  tags,
  permission,
  audit: 'domain.added',
  params: storeParams,
  body: CreateDomainRequest,
  responses: { 201: Domain, ...refusals, 409: Problem, 422: Problem },
});

export const getDomain = defineRoute({
  operationId: 'getDomain',
  surface: 'admin',
  method: 'GET',
  path: `${DOMAINS_PATH}/{domainId}`,
  summary: 'Get a domain',
  tags,
  permission,
  params: domainParams,
  responses: { 200: Domain, ...refusals },
});

export const deleteDomain = defineRoute({
  operationId: 'deleteDomain',
  surface: 'admin',
  method: 'DELETE',
  path: `${DOMAINS_PATH}/{domainId}`,
  summary: 'Remove a domain',
  description: 'It no longer serves the store, and any store may connect it.',
  tags,
  permission,
  audit: 'domain.removed',
  params: domainParams,
  responses: { 204: null, ...refusals, 409: Problem },
});

export const verifyDomain = defineRoute({
  operationId: 'verifyDomain',
  surface: 'admin',
  method: 'POST',
  path: `${DOMAINS_PATH}/{domainId}/verify`,
  summary: 'Look at a domain again',
  description: 'Within a minute: read the domain again to see what was found.',
  tags,
  permission,
  audit: 'domain.check_requested',
  params: domainParams,
  responses: { 202: Domain, ...refusals, 409: Problem },
});

export const makeDomainPrimary = defineRoute({
  operationId: 'makeDomainPrimary',
  surface: 'admin',
  method: 'POST',
  path: `${DOMAINS_PATH}/{domainId}/primary`,
  summary: 'Make a domain primary',
  description: 'It must be verified and have its certificate.',
  tags,
  permission,
  audit: 'domain.primary_changed',
  params: domainParams,
  responses: { 200: Domain, ...refusals, 409: Problem },
});

export const DOMAIN_ROUTES = Object.freeze([
  listDomains,
  createDomain,
  getDomain,
  deleteDomain,
  verifyDomain,
  makeDomainPrimary,
] as const);
