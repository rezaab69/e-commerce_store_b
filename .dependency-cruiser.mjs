// @ts-check
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const WORKSPACE = '^(apps|packages|themes|tools|e2e)/';
const PRODUCTION_SOURCE = '^(apps|packages|themes)/[^/]+/src/';
const TEST_FILE = '\\.test\\.tsx?$';
const API_MODULES = '^apps/api/src/modules/';

/** @type {{ tiers: string[][] }} */
const { tiers: MODULE_TIERS } = JSON.parse(
  readFileSync(join(import.meta.dirname, 'apps', 'api', 'module-tiers.json'), 'utf8'),
);

/**
 * One rule per tier of apps/api/module-tiers.json: its modules must not import modules of a
 * higher tier (system architecture §6.3).
 *
 * @returns {import('dependency-cruiser').IForbiddenRuleType[]}
 */
function moduleTierRules() {
  return MODULE_TIERS.slice(0, -1).map((tier, index) => {
    const higher = MODULE_TIERS.slice(index + 1).flat();
    return {
      name: `api-modules-depend-downward-from-tier-${String(index)}`,
      comment:
        `${tier.join(', ')} may not import modules of a higher tier ` +
        '(system architecture §6.3; apps/api/module-tiers.json).',
      severity: 'error',
      from: { path: `${API_MODULES}(${tier.join('|')})/` },
      to: { path: `${API_MODULES}(${higher.join('|')})/` },
    };
  });
}

/**
 * Dependency rules between workspace packages (engineering standards §1) and between the API's
 * modules and layers (system architecture §6.2–6.3, engineering standards §4.1). The system data
 * source restriction (P0-WP4) is added by the work package that creates it. Run with
 * `pnpm lint:deps`; it is part of `pnpm lint`.
 *
 * @type {import('dependency-cruiser').IConfiguration}
 */
export default {
  forbidden: [
    {
      name: 'api-modules-through-public-interface',
      comment:
        'A module imports another module only through its index.ts, never its internals ' +
        '(system architecture §6.3).',
      severity: 'error',
      from: { path: `${API_MODULES}([^/]+)/` },
      to: {
        path: API_MODULES,
        pathNot: [`${API_MODULES}$1/`, `${API_MODULES}[^/]+/index\\.ts$`],
      },
    },
    ...moduleTierRules(),
    {
      name: 'api-domain-is-pure',
      comment:
        'Domain code imports only its own domain and @sb/core: no framework, ORM or I/O ' +
        '(engineering standards §4.1).',
      severity: 'error',
      from: { path: `${API_MODULES}([^/]+)/domain/`, pathNot: TEST_FILE },
      to: { pathNot: [`${API_MODULES}$1/domain/`, '^packages/core/'] },
    },
    {
      name: 'api-application-not-to-adapters',
      comment:
        'Use cases depend on ports they declare, not on repositories, adapters or controllers ' +
        '(engineering standards §4.1).',
      severity: 'error',
      from: { path: `${API_MODULES}([^/]+)/application/` },
      to: { path: `${API_MODULES}$1/(infrastructure|interface)/` },
    },
    {
      name: 'api-application-knows-no-http-or-sql',
      comment: 'Use cases know nothing of HTTP, SQL or queues (engineering standards §4.1).',
      severity: 'error',
      from: { path: `${API_MODULES}[^/]+/application/`, pathNot: TEST_FILE },
      to: {
        path: '(^|/)node_modules/(pg|drizzle-orm|ioredis|bullmq|fastify|@nestjs/platform-fastify)/',
      },
    },
    {
      name: 'api-infrastructure-not-to-interface',
      comment: 'Adapters do not depend on controllers, processors or subscribers.',
      severity: 'error',
      from: { path: `${API_MODULES}([^/]+)/infrastructure/` },
      to: { path: `${API_MODULES}$1/interface/` },
    },
    {
      name: 'db-system-data-source-restricted',
      comment:
        'The system data source bypasses row-level security: only designated system code imports ' +
        'it, namely apps/api/src/system/, tools/ and the database and testing packages ' +
        '(data model §1.1, engineering standards §1).',
      severity: 'error',
      from: { pathNot: ['^packages/(db|testing)/', '^tools/', '^apps/api/src/system/'] },
      to: { path: '^packages/db/src/system\\.ts$' },
    },
    {
      name: 'console-not-to-system-data-source',
      comment:
        'The console’s routes run in the API, which never has the system role: what they cannot do ' +
        'as sb_runtime, the worker or `pnpm platform` does (P7-WP4).',
      severity: 'error',
      from: { path: '^apps/api/src/system/console/', pathNot: '\\.test\\.ts$' },
      to: { path: '^packages/db/src/system\\.ts$' },
    },
    {
      name: 'api-runtime-not-to-modules',
      comment:
        'The runtime (HTTP pipeline, logging, connections, queues) sits below the business ' +
        'modules and never imports them.',
      severity: 'error',
      from: { path: '^apps/api/src/runtime/' },
      to: { path: API_MODULES },
    },
    {
      name: 'no-circular',
      comment: 'Circular dependencies make code hard to reason about and impossible to split.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      comment:
        'Every import must resolve. A deep import into another workspace package fails here, ' +
        'because packages expose only their entry point. Only the texts the admin splits from its ' +
        'catalogs are made by its build (apps/admin/admin-texts.ts), which fails without them.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true, pathNot: '^@sb/i18n/messages/(?:en|fa)[?]editor$' },
    },
    {
      name: 'no-undeclared-dependencies',
      comment: 'A package imports only what its own package.json declares.',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
    {
      name: 'not-to-dev-dependency',
      comment:
        'Production code must not import development dependencies. A peer dependency, such as ' +
        "React in packages/ui, is also a development dependency for the package's own tests.",
      severity: 'error',
      from: { path: PRODUCTION_SOURCE, pathNot: TEST_FILE },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only', 'npm-peer'] },
    },
    {
      name: 'no-relative-imports-across-packages',
      comment:
        'Another workspace package is reached through its package name and entry point, ' +
        'never through a relative path.',
      severity: 'error',
      from: { path: '^(apps|packages|themes|tools)/([^/]+)/' },
      to: { path: WORKSPACE, pathNot: '^$1/$2/', dependencyTypes: ['local'] },
    },
    {
      name: 'packages-not-to-apps',
      comment: 'Packages never depend on apps.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'nothing-depends-on-tools-or-e2e',
      comment: 'Tools and end-to-end tests sit on top of the workspace; nothing depends on them.',
      severity: 'error',
      from: { path: '^(apps|packages|themes)/' },
      to: { path: '^(tools|e2e)/' },
    },
    {
      name: 'apps-not-to-other-apps',
      comment: 'Apps share code through packages, never by importing each other.',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    // The kernel and theme rules govern code in src/. Tool configuration next to it, such as
    // eslint.config.js importing @sb/config, is not part of the dependency graph they protect.
    {
      name: 'core-depends-on-nothing',
      comment: 'core is the base of the shared kernel and has no workspace dependencies.',
      severity: 'error',
      from: { path: '^packages/core/src/' },
      to: { path: WORKSPACE, pathNot: '^packages/core/' },
    },
    {
      name: 'contracts-depend-only-on-core',
      comment: 'contracts may depend on core and nothing else in the workspace.',
      severity: 'error',
      from: { path: '^packages/contracts/src/' },
      to: { path: WORKSPACE, pathNot: '^packages/(contracts|core)/' },
    },
    {
      name: 'pricing-depends-only-on-core-and-contracts',
      comment: 'pricing may depend on core and contracts and nothing else in the workspace.',
      severity: 'error',
      from: { path: '^packages/pricing/src/' },
      to: { path: WORKSPACE, pathNot: '^packages/(pricing|contracts|core)/' },
    },
    {
      name: 'front-ends-use-only-the-public-api',
      comment:
        'The admin, the console, the storefront and the site reach data only through the API and its contracts, never ' +
        'through the database or the test harness (CLAUDE.md, rules never broken).',
      severity: 'error',
      from: { path: '^apps/(admin|platform-admin|storefront|web)/' },
      to: { path: '^packages/(db|testing)/' },
    },
    {
      name: 'api-client-depends-only-on-contracts-and-core',
      comment: 'The typed client is derived from the contracts and nothing else in the workspace.',
      severity: 'error',
      from: { path: '^packages/api-client/src/' },
      to: { path: WORKSPACE, pathNot: '^packages/(api-client|contracts|core)/' },
    },
    {
      name: 'sdk-depends-on-nothing',
      comment:
        'The SDK runs in programs of other people (P8-WP1): nothing of the workspace is there. Its ' +
        'generated types are all it knows of the contracts.',
      severity: 'error',
      from: { path: '^packages/sdk/src/', pathNot: '[.]test[.]ts$' },
      to: { path: WORKSPACE, pathNot: '^packages/sdk/src/' },
    },
    {
      name: 'i18n-depends-only-on-core',
      comment: 'Catalogs and formatters need only the money and currency types of core.',
      severity: 'error',
      from: { path: '^packages/i18n/src/' },
      to: { path: WORKSPACE, pathNot: '^packages/(i18n|core)/' },
    },
    {
      name: 'telemetry-depends-only-on-config',
      comment:
        'Server-side observability builds on the environment helpers alone, so every server ' +
        'process can load it before anything else (P0-WP7).',
      severity: 'error',
      from: { path: '^packages/telemetry/src/' },
      to: { path: WORKSPACE, pathNot: '^packages/(telemetry|config)/' },
    },
    {
      name: 'admin-not-to-server-telemetry',
      comment:
        'The admin and the console run in browsers; @sb/telemetry is for Node.js server processes only.',
      severity: 'error',
      from: { path: '^apps/(admin|platform-admin)/' },
      to: { path: '^packages/telemetry/' },
    },
    {
      name: 'ui-depends-on-nothing-in-the-workspace',
      comment:
        'Components receive their text and data as props, so the design system stays free of ' +
        'catalogs, contracts and clients.',
      severity: 'error',
      from: { path: '^packages/ui/src/' },
      to: { path: WORKSPACE, pathNot: '^packages/ui/' },
    },
    {
      name: 'themes-use-only-the-theme-sdk',
      comment:
        'From the workspace, a theme imports only @sb/theme-sdk, its own files and, as the other ' +
        'first-party themes do, the base theme whose sections they share (storefront §3).',
      severity: 'error',
      from: { path: '^themes/([^/]+)/src/' },
      to: { path: WORKSPACE, pathNot: ['^packages/theme-sdk/', '^themes/$1/', '^themes/base/'] },
    },
    {
      name: 'themes-use-only-react',
      comment: 'Theme code imports no third-party package other than React, and no Node.js module.',
      severity: 'error',
      from: { path: '^themes/[^/]+/src/', pathNot: TEST_FILE },
      to: {
        dependencyTypes: ['core', 'npm', 'npm-dev', 'npm-optional', 'npm-peer', 'npm-bundled'],
        pathNot: ['(^|/)node_modules/(react|react-dom)/', '^packages/theme-sdk/'],
      },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules'] },
    // k6 scripts import k6's own modules, which exist only in its runtime (e2e/load/).
    exclude: {
      path: ['(^|/)(dist|coverage|\\.turbo|\\.vitest|\\.next|test-results)/', '\\.k6\\.js$'],
    },
    tsPreCompilationDeps: true,
    skipAnalysisNotInRules: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.cjs', '.json'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
};
