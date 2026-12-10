# @meddleware/web-utils

Framework-free helpers shared by the Meddleware frontends and client libraries. No Vue, no DOM at import time, no side effects,
no runtime dependencies. One entry, tree-shakeable named exports.

| Area | Exports |
| --- | --- |
| Exact amounts | `parseFixed`, `formatFixed` (bigint base units: exact, optional rounding, padding, grouping) |
| Coins | `suiToMist`, `mistToSui`, `formatCoinAmount`, `formatCoinExact`, `MIST_PER_SUI`, `COIN_DECIMALS` |
| Money | `formatUsd`, `parseUsd` (micro-US-dollars) |
| Time | `formatDateTime`, `formatDate`, `formatClock`, `formatWindow`, `toLocalInput`, `fromLocalInput`, `dayKey`, `offsetMinutes`, `isZone`, `browserZone` |
| Calendar | `monthGrid`, `shiftMonth`, `monthNames`, `weekdayNames`, `MONTHS`, `WEEKDAYS` |
| Async | `createGeneration` (the latest call wins), `createOperationScope` (explicit invalidation), `fetchJson`, `describeUrl`, `fetchWithTimeout`, `readBoundedText`, `readBoundedJson`, `HttpError` |
| Errors, text | `errorMessage`, `parseProblem`, `describeProblem` (RFC 9457), `humanize`, `formatBytes`, `isObj`, `str` |
| Browser | `safeStorage`, `safeFileName`, `triggerDownload` |
| Links | `safeHref`, `safePath`, `safeIcon`, `suiExplorerUrl`, `walruscanBlobUrl`, `truncateMiddle` |
| Status | `parseSnapshot`, `isStatusLevel`, `STATUS_LABEL`, `STATUS_HEADLINE` and the `Status*` types |
| Networks | `networkAvailability` (which networks the deployment records say are live, partial or coming) and the `ChainNetwork`, `NetworkStatus`, `NetworkAvailability` types |
| Limits and types | `DEFAULT_MAX_JSON_BYTES` (1 MiB, the `fetchJson` cap), `DEFAULT_TRUNCATE_CHARS` (`[12, 10]`), and the option and shape types the functions above take (`FetchJsonOptions`, `FormatFixedOptions`, `FormatOptions`, `Cell`, `OperationToken`, `SuiNetwork`, `SuiExplorerKind`, `WalrusExplorerNetwork`) |

## Why exact

A chain amount is a bigint count of base units. Going through `Number` loses precision above 2^53 and rounds ties by binary
representation, so the figure on screen can differ from the figure paid. `formatFixed` and friends work on the decimal digits:
the same on every machine, no float anywhere.

```ts
import { formatCoinAmount, formatCoinExact, suiToMist } from '@meddleware/web-utils'

suiToMist('0.0000005')            // 500n
formatCoinAmount(13_100_000n, 'WAL') // "0.0131 WAL"
formatCoinAmount(10_000n, 'SUI')     // "0.00001 SUI"  (a tiny amount is not shown as 0.0000)
formatCoinExact(10_000_001n, 'SUI')  // "0.010000001 SUI"  (what a person approves is what is paid)
```

## Stale results

```ts
const generation = createGeneration()
async function load() {
  const current = generation.begin()
  const rows = await fetchRows()
  if (!current()) return // a newer load started; drop this result
  state.rows = rows
}
```

`createOperationScope` is the variant where beginning an operation does not cancel others: only `invalidate()` (a network or
account change) does.

## Fetching

`fetchJson(url, { timeoutMs, fetcher, init, maxBytes })` asks for JSON without credentials or cache, bounds the headers and the body
by a timeout, throws `HttpError` (with `status`) for a non-2xx response, and names the request for a timeout, an oversized body or invalid JSON by its origin only (`describeUrl`), never its user name, path or query, because an address can carry a credential.

## Links

`safeHref` returns a normalised `https:` URL (or `http:` on localhost) and `undefined` for anything else, including credentials,
control characters and other schemes. Bind a link to an element only through `safeHref`, `safePath`, `suiExplorerUrl` or
`walruscanBlobUrl`; `@meddleware/eslint-config` enforces it in templates.

## Development

The package ships its TypeScript source plus the declarations built from it. The checks, all run in CI on every push:

```bash
npm ci               # install exactly the lockfile
npm run type-check   # tsc --noEmit over src/ and tests/
npm run lint         # eslint (typescript-eslint recommended)
npm test             # 102 tests, plain Node (no jsdom): every export in both directions
npm run build        # dist/*.d.ts
node .github/audit-gate.mjs   # the dependency gate
npm pack --dry-run   # what the tarball would contain
```

A new helper goes in its own module under `src/`, is re-exported from `src/index.ts`, and comes with a test for the allowed form and the refused
one. The rules for changing a helper are in [`CLAUDE.md`](CLAUDE.md); how to propose a change is in [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Open standards

What this project speaks, what is planned and where you can extend it: [docs/INTEROP.md](docs/INTEROP.md).
