# ADR-028: Partner themes are reviewed as source and built into the platform

- **Status:** Proposed (accepted when the owner merges P8-WP4)
- **Date:** 2026-12-29
- **Relates to:** [Storefront §13, §14 and §17](../architecture/05-storefront-and-theme-engine.md), [ADR-023](0023-staging-on-one-linux-server.md), [ADR-027](0027-apps-are-oauth-clients-installed-per-store.md), THM-015, THM-016, PLT-009

## Context

A theme is React code whose sections render on the storefront's server, in the same process that renders every store. Partners are to build themes and submit them (THM-016). Three ways to run their code were left open in storefront §17: build reviewed themes into the platform, run separately built bundles in an isolated runtime, or deploy each theme on its own.

What decides it:

- Code in that process can read what the process can: the service signing key, the shared cache, every store's requests. A review reduces that risk; it does not isolate.
- The platform runs on a few Linux servers with Docker Compose, without a hosted service for isolates or routing at an edge.
- Nobody knows yet how many partners there will be. The first are likely to be few.
- Themes import only `@sb/theme-sdk` and React. That rule has held since P3 and keeps every option open.

## Decision

Partners submit their theme's **source**. After automated checks and a person's review it is added to the repository and built into the storefront like a first-party theme.

1. **What is submitted** is one JSON document of text files, made by the command-line tool: source, locales, templates and the manifest, with no build output, no dependencies besides the SDK and React, and no scripts to run at installation. It is sent with an API token of a development store, so that the partner is known and no other credential is needed.
2. **Automated checks** run twice, on the partner's machine and when the theme arrives: the rules of storefront §14, a list of files and imports that are allowed, sizes, and a ban on what theme code never needs (`process`, `fetch`, `eval`, `globalThis`, Node modules, inline scripts). The platform never executes submitted code while it checks an upload: that is static. Code runs for the first time in the pipeline of the pull request, where no secret is present.
3. **A person reviews the source** in the platform console and accepts it or sends it back with reasons.
4. **An accepted theme becomes a pull request** that adds its source under `themes/` (`pnpm themes:import`). The same quality matrix as for first-party themes has to pass. It reaches stores with the next deployment.
5. **Updates** go the same way. Minor versions are additive, proven by the comparison of manifests, and reach every store; a new major is opt-in, with migrations and a draft to review (THM-015).

## Alternatives considered

- **Separately built bundles in an isolated runtime.** Partners could release on their own. It needs an isolate that runs React server components with hard limits on memory and time, a protocol for data, and its own operations: months of work before the first partner theme, and slower pages for all of them.
- **One deployment per theme.** The strongest isolation. Each theme would hold a Next.js process of several hundred megabytes on the platform's own servers, and requests would have to be routed by store and theme.

## Consequences

- Reviewing takes a person's time, and partners wait for the platform's releases. That is acceptable while submissions are few.
- A reviewed theme has the same power as our own code. The reviewer is therefore told what the checks cannot see, and an update is reviewed like a first version.
- A theme can be withdrawn from new stores at once, without a release. Taking its code out needs a release and another theme for the stores that use it.
- The command-line tool needs the SDK as a package that partners can install; publishing it waits for the owner's name and account on npm, as with P8.1.5.

## Revisit when

- More than about ten partner themes are maintained, or reviews wait longer than two weeks.
- A partner needs to release more often than the platform does.
- A reviewed theme causes a security incident.
