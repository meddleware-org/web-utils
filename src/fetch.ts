// Bounded network reads. Every request has a timeout, and a response body is read with a size cap before it is parsed, so a slow or
// oversized reply from a third party fails with a clear message instead of stalling the page.

import { readBoundedJson } from './bounded.js'
import { parseProblem, type Problem } from './problem.js'

export { readBoundedJson, readBoundedText } from './bounded.js'

/** The shape of `fetch`, so a test can pass a stand-in. */
type Fetcher = typeof fetch

/** The body size {@link fetchJson} accepts unless told otherwise: 1 MiB, hundreds of times what any JSON document it reads needs. */
export const DEFAULT_MAX_JSON_BYTES = 1024 * 1024

/**
 * How to name a request in a message: its origin only (scheme, host and port), never the user name, password, path or query, because a
 * configured address can carry a credential in any of those (`https://user:pass@host/token/abc?key=1`). A plain path (`/api/x`) is the app's
 * own route, so it is kept without its query and fragment. Anything else (a string `new URL` cannot parse) is named only "the request".
 * @param url - the address that was requested
 * @returns text safe to put in an error message, a log line or the page
 */
export function describeUrl(url: string): string {
  try {
    // A scheme with no host (`data:`, `u:p@host/path` read as scheme `u:`) has the opaque origin "null": it names nothing, so say nothing.
    const origin = new URL(url).origin
    return origin === 'null' ? 'the request' : origin
  } catch {
    // Not absolute. A path that starts with one slash cannot hold a user name or a host; anything else might, so it is not repeated.
    const path = url.split(/[?#]/)[0] ?? ''
    return /^\/(?!\/)/.test(path) ? path : 'the request'
  }
}

/** A non-2xx response. */
export class HttpError extends Error {
  /** The HTTP status code the server answered with. */
  readonly status: number
  /** The RFC 9457 problem the server answered with (`about:blank` with the status phrase when it sent none), for a tool to show with `describeProblem`. */
  readonly problem?: Problem
  /**
   * @param status - the response's status code
   * @param problem - the parsed problem document, when the caller read one
   */
  constructor(status: number, problem?: Problem) {
    super(`HTTP ${status}`)
    this.name = 'HttpError'
    this.status = status
    if (problem) this.problem = problem
  }
}

/** Options for {@link fetchJson}. */
export interface FetchJsonOptions {
  /** Time allowed for the headers and the body (default 10 s). */
  timeoutMs?: number
  /** The fetch to use (default: the global one, looked up at call time so a test can replace it). */
  fetcher?: Fetcher
  /** Extra request options (headers are merged over `accept: application/json`). */
  init?: RequestInit
  /** Refuse a body larger than this many bytes (default {@link DEFAULT_MAX_JSON_BYTES}; `Infinity` lifts the cap). */
  maxBytes?: number
}

/**
 * GET a JSON document: `accept: application/json`, no credentials, no cache, a timeout covering headers and body, and a size cap on the
 * body ({@link DEFAULT_MAX_JSON_BYTES} by default). Rejects with an {@link HttpError} for a non-2xx status (its `problem` holds the parsed RFC 9457 body), and a clear message for a
 * timeout, an oversized body or invalid JSON.
 * @param url - the address to read (a failure message names its origin only, see {@link describeUrl}, never a user name, path or query)
 * @param options - the timeout, fetch, extra request options and size cap
 * @returns the parsed JSON, as `unknown`: the caller validates its shape
 */
export async function fetchJson(url: string, options: FetchJsonOptions = {}): Promise<unknown> {
  const { timeoutMs = 10_000, init, maxBytes = DEFAULT_MAX_JSON_BYTES } = options
  // Looked up when the call is made, not at import, so a test (or a polyfill) that replaces `globalThis.fetch` later is honoured.
  const fetcher: Fetcher = options.fetcher ?? ((...args) => globalThis.fetch(...args))
  const res = await fetchWithTimeout(
    fetcher,
    url,
    // No credentials and no cache: a third party's JSON is read as an anonymous, fresh request (no cookie is ever sent).
    { credentials: 'omit', cache: 'no-cache', ...init, headers: { accept: 'application/json', ...(init?.headers as Record<string, string> | undefined) } },
    timeoutMs,
    describeUrl(url),
  )
  // A failure carries its problem document (RFC 9457), read with a size cap and never throwing, so a tool can say what happened and what to do next.
  if (!res.ok) throw new HttpError(res.status, await parseProblem(res))
  return readBoundedJson(res, maxBytes, describeUrl(url))
}

/**
 * `fetcher(url, init)` with a timeout that covers the headers and the body. A timeout or any other network failure rejects with a
 * message naming `label`.
 * @param fetcher - the fetch to use
 * @param url - the address
 * @param init - request options (a `signal` is added; any of its own is replaced)
 * @param timeoutMs - the time allowed, in milliseconds
 * @param label - what to call the request in the error message
 * @returns the response, with its body still unread
 */
export async function fetchWithTimeout(fetcher: Fetcher, url: string, init: RequestInit, timeoutMs: number, label: string): Promise<Response> {
  try {
    // AbortSignal.timeout keeps the deadline running while the body is read, so a server that sends headers and then stalls still times out.
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      throw new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`, { cause: e })
    }
    throw e
  }
}
