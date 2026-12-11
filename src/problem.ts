// RFC 9457 problem details (`application/problem+json`): one parser for the errors the platform's services and the upload relay answer with, and
// one renderer that turns a problem type into a plain sentence and a next step, so no tool shows a raw code (INTEROP_PRIMITIVES.md P1, FU-0185).
// Framework-free: no Vue, no DOM at import time. The members `detail` and any extension are TEXT: render them with text interpolation, never as HTML.
import { readBoundedText } from './bounded.js'
import { safeHref } from './safe-href.js'

/** The most of a response body that is read for a problem document: 64 KiB, far more than any problem needs. */
const MAX_PROBLEM_BYTES = 64 * 1024

/** A problem document as this library hands it on. */
export interface Problem {
  /** The problem type (a URI reference); `about:blank` when the response named none, meaning "see the HTTP status". */
  readonly type: string
  /** A short title: from the document, else the HTTP status text. */
  readonly title: string
  /** The HTTP status of the response (the response's own status wins over any `status` member in the body). */
  readonly status: number
  /** An explanation specific to this occurrence, as text only; absent when the document has none. */
  readonly detail?: string
  /** A reference that identifies this occurrence, as text. */
  readonly instance?: string
  /** `type` as a link, only when {@link safeHref} accepts it (https); otherwise absent. */
  readonly typeHref?: string
  /** `instance` as a link, only when {@link safeHref} accepts it; otherwise absent. */
  readonly instanceHref?: string
  /** Every other member of the document (the RFC's extension members), unvalidated: the caller checks the ones it uses. */
  readonly extensions: Record<string, unknown>
}

/** A sentence a person reads, and what to do next. */
export interface Described {
  /** What happened, in plain words. */
  readonly sentence: string
  /** What to do next; absent when the caller's table gives none. */
  readonly next?: string
}

/** One row of the table the caller supplies to {@link describeProblem}. */
export interface KnownProblem {
  /** What happened, in plain words (the copy standard: no code, no jargon). */
  readonly sentence: string
  /** What to do next. */
  readonly next?: string
}

/** The recommended HTTP status phrases for the codes the platform's services answer with (a `Response` built without one, as in HTTP/2, has an empty `statusText`). */
const STATUS_PHRASE: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
  508: 'Loop Detected',
}

/** The members the RFC defines; every other member is an extension. */
const STANDARD = new Set(['type', 'title', 'status', 'detail', 'instance'])

/** Is this an `application/problem+json` media type (parameters such as a charset are allowed)? */
function isProblemJson(contentType: string | null): boolean {
  return /^application\/problem\+json\b/i.test(contentType ?? '')
}

/** A string member, or undefined when it is missing or another type. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Read a response as a problem document. Never throws on a bad body: a response that is not problem+json (an HTML page from a proxy, an empty
 * body, invalid JSON, a body over 64 KiB) becomes `about:blank` with the HTTP status and its status text as the title.
 * @param response - the response to read (its body is consumed)
 * @returns the problem
 */
export async function parseProblem(response: Response): Promise<Problem> {
  // The fallback every failure path returns: the status and its text, nothing from the body.
  const blank: Problem = { type: 'about:blank', title: response.statusText || STATUS_PHRASE[response.status] || `HTTP ${response.status}`, status: response.status, extensions: {} }
  if (!isProblemJson(response.headers.get('content-type'))) {
    // Free the connection without reading what is not ours to read.
    await response.body?.cancel().catch(() => undefined)
    return blank
  }
  let doc: unknown
  try {
    doc = JSON.parse(await readBoundedText(response, MAX_PROBLEM_BYTES, 'The problem document'))
  } catch {
    return blank
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return blank
  const body = doc as Record<string, unknown>
  const type = text(body.type) ?? 'about:blank'
  const instance = text(body.instance)
  const detail = text(body.detail)
  const extensions: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(body)) if (!STANDARD.has(k)) extensions[k] = v
  return {
    type,
    title: text(body.title) ?? blank.title,
    status: response.status,
    ...(detail ? { detail } : {}),
    ...(instance ? { instance } : {}),
    ...(safeHref(type === 'about:blank' ? undefined : type) ? { typeHref: safeHref(type) } : {}),
    ...(safeHref(instance) ? { instanceHref: safeHref(instance) } : {}),
    extensions,
  }
}

/**
 * The row of the caller's table that fits a problem, or undefined. Keys are tried most specific first: the problem `type` (a URI), then the stable code a first-party API sends as the
 * extension member `code` (else `error`), then the HTTP status as a string (`'404'`). Our own APIs answer `type: about:blank` and name the case in the code (D178), so the code is the key that counts.
 * @param problem - the parsed problem
 * @param known - the caller's table
 * @returns the matching row, if any
 */
export function matchProblem(problem: Problem, known: Readonly<Record<string, KnownProblem>>): KnownProblem | undefined {
  // `about:blank` names no case, so it is never a key: an own-property lookup keeps `__proto__` and friends out of the table.
  const own = (key: string | undefined): KnownProblem | undefined => (key !== undefined && Object.hasOwn(known, key) ? known[key] : undefined)
  const code = text(problem.extensions.code) ?? text(problem.extensions.error)
  return (problem.type === 'about:blank' ? undefined : own(problem.type)) ?? own(code) ?? own(String(problem.status))
}

/**
 * Turn a problem into a plain sentence and a next step, from a table the caller supplies (the copy standard: say what happened and what to do, never a code).
 * The row is found by {@link matchProblem} (type, then the extension code, then the status). No row yields the problem's own title and no next step.
 * @param problem - the parsed problem
 * @param options - `known`: problem type URI, stable code or status to its sentence and next step
 * @returns the sentence and, when the table has one, the next step
 */
export function describeProblem(problem: Problem, options: { known: Readonly<Record<string, KnownProblem>> }): Described {
  const row = matchProblem(problem, options.known)
  if (row) return row.next ? { sentence: row.sentence, next: row.next } : { sentence: row.sentence }
  // Never an empty sentence: the title, else the status, else a fixed phrase.
  return { sentence: problem.title || (problem.status ? `The request failed (HTTP ${problem.status}).` : 'The request failed.') }
}
