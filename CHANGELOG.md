# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.0.8] - 2026-12-11

- `matchProblem` (new, exported) and `describeProblem` find a row of the caller's table by the problem `type`, then by the stable code a first-party API sends as the extension member `code` (else `error`), then by the HTTP status as a string. Our own APIs answer `type: about:blank` and name the case in the code (D178), so a table keyed by code works with them; a table keyed by type URI works as before. Keys are own properties only (FU-0279).

## [0.0.7] - 2026-12-10

- `fetchJson` attaches the failed response's RFC 9457 problem to the `HttpError` it throws (`error.problem`: read with the 64 KiB cap, never throwing, `about:blank` with the status phrase when the body is not a problem document), so a tool can show `describeProblem` (a sentence and a next step) instead of a bare status (FU-0185). The bounded body reads moved to `bounded.ts` (same exports) to keep the module graph acyclic.

## [0.0.6] - 2026-12-10

### Fixed

- `fetchJson` no longer repeats the whole address in a timeout, oversized-body or invalid-JSON message: it names the origin only (a user name, password, path or query can carry a credential). An echo test covers it (CONF lens, audit F10).

### Added

- `describeUrl(url)` (`src/fetch.ts`): names a request by its origin only, for messages, logs and pages.
- `parseProblem(response)` and `describeProblem(problem, { known })` (`src/problem.ts`): RFC 9457 problem details. The parser reads `application/problem+json` (at most 64 KiB), answers anything else (an HTML page from a proxy, an empty or invalid body) as `about:blank` with the HTTP status and its phrase, lets the HTTP status win over the body's, keeps `detail` as text, and offers `type` and `instance` as links only when `safeHref` accepts them; the renderer maps a problem type to a plain sentence and a next step from a table the caller supplies, and uses the title for an unknown type (INTEROP_PRIMITIVES.md P1, FU-0185). Tests use RFC 9457's own examples.

### Security

- `package-lock.json`: minimatch 11.0.12 (the low advisory GHSA-3924-r96c-gp9w covered 11.0.6 to 11.0.9); `npm audit` reports 0 vulnerabilities.

### Changed

- The CI dependency gate copy in `.github/audit-gate.mjs` is now byte-identical to `@meddleware/frontend-config`'s `mw-audit-gate`, which the workspace checks (FU-0196).

## [0.0.5] - 2026-11-27

### Changed
- Documentation pass (line-level annotation): every source file, test, workflow and configuration file explains itself; a Development section
  and a complete export table in the README (`networkAvailability`, the limits and the option types were missing); Commands and Related
  sections in CLAUDE.md; CONTRIBUTING.md and AGENTS.md. No behaviour change.
- Three tests import the function they test at the top of the file instead of with a dynamic `import()` inside the test.

## [0.0.4] - 2026-11-08

### Fixed

- `parseSnapshot` no longer removes ampersands and quotes from group and component names ("Identity & Access" showed as "Identity  Access"); angle brackets are still stripped.

## [0.0.3] - 2026-11-07

### Added

- `networkAvailability`: which networks the platform is deployed on, from the deployment records.

## [0.0.2] - 2026-11-01

### Fixed

- `suiToMist` no longer rounds a number with more than nine decimals (`5e-10` was one MIST); numbers are written out exactly and refused
  like the string form.
- `fetchJson` caps the body at 1 MiB unless told otherwise (`DEFAULT_MAX_JSON_BYTES`; `maxBytes: Infinity` lifts it).
- `errorMessage` follows at most eight `cause` links, so a looping error object cannot overflow the stack.
- The `formatBytes` documentation matches its behaviour.
- `formatUsd` shows `—` for a value that is not a finite number (a field left out of a server's reply or an older audit record) instead of throwing `BigInt(NaN)` in the middle of a render.

## [0.0.1] - 2026-10-31

### Added

- First release: the helpers that the frontends each carried their own copy of, with their tests. Exact bigint amount formatting
  (`formatFixed`, coin and USD helpers; `formatCoinAmount` no longer goes through a float), time zone and date formatting with
  cached formatters, a month grid with Intl names, generation and operation-scope guards, bounded fetching, safe storage, links,
  downloads and file names, and the status snapshot parser with one shared wording.
