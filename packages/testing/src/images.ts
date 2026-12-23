// The images of `pnpm infra:up` (infra/docker/compose.yaml), so integration tests run against the
// same versions as development. images.test.ts keeps the two in step.

export const POSTGRES_IMAGE = 'postgres:18.7-trixie';

export const VALKEY_IMAGE = 'valkey/valkey:9.1.3-trixie';

export const STORAGE_IMAGE = 'rustfs/rustfs:1.0.5';

export const IMGPROXY_IMAGE = 'darthsim/imgproxy:v4.0.24';

export const SEARCH_IMAGE = 'getmeili/meilisearch:v1.56.2';

/** For tests alone: nothing local reads returned email. */
export const MAILBOX_IMAGE = 'dovecot/dovecot:2.4.2';
