/**
 * Tests for the RFC 9457 problem-details helpers (`src/problem.ts`): the RFC's own examples as fixtures, the `about:blank` fallback for a
 * response that is not problem+json, the size cap, the HTTP status winning over the body's, text-only `detail`, and links only when `safeHref` accepts.
 */
import { describe, expect, it } from 'vitest'
import { describeProblem, matchProblem, parseProblem } from '../src/problem.js'

/** A response with a problem+json body. */
const problem = (body: unknown, status: number, type = 'application/problem+json') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })

describe('parseProblem: the RFC 9457 examples', () => {
  // RFC 9457 section 3 example: an out-of-credit problem with extension members.
  it('reads the out-of-credit example with its extension members', async () => {
    const p = await parseProblem(
      problem(
        {
          type: 'https://example.com/probs/out-of-credit',
          title: 'You do not have enough credit.',
          detail: 'Your current balance is 30, but that costs 50.',
          instance: '/account/12345/msgs/abc',
          balance: 30,
          accounts: ['/account/12345', '/account/67890'],
        },
        403,
      ),
    )
    expect(p.type).toBe('https://example.com/probs/out-of-credit')
    expect(p.status).toBe(403)
    expect(p.title).toBe('You do not have enough credit.')
    expect(p.detail).toBe('Your current balance is 30, but that costs 50.')
    expect(p.instance).toBe('/account/12345/msgs/abc')
    expect(p.extensions).toEqual({ balance: 30, accounts: ['/account/12345', '/account/67890'] })
  })

  // RFC 9457 section 3 example: a problem with an errors list as an extension member.
  it('reads the validation example with its errors extension', async () => {
    const p = await parseProblem(
      problem({ type: 'https://example.net/validation-error', title: 'Your request is not valid.', errors: [{ detail: 'must be a positive integer', pointer: '#/age' }] }, 422),
    )
    expect(p.status).toBe(422)
    expect(p.extensions.errors).toEqual([{ detail: 'must be a positive integer', pointer: '#/age' }])
  })
})

describe('parseProblem: what is not a problem document', () => {
  it('treats about:blank as the default and takes the title from the status text', async () => {
    const p = await parseProblem(problem({}, 404))
    expect(p).toMatchObject({ type: 'about:blank', status: 404, title: 'Not Found' })
  })

  it('answers a proxy HTML page with about:blank, the status and the status text, and no detail', async () => {
    const p = await parseProblem(new Response('<html><body>Bad gateway</body></html>', { status: 502, statusText: 'Bad Gateway', headers: { 'content-type': 'text/html' } }))
    expect(p).toMatchObject({ type: 'about:blank', status: 502, title: 'Bad Gateway' })
    expect(p.detail).toBeUndefined()
  })

  it('answers an empty body, and a body that is not JSON, without throwing', async () => {
    expect((await parseProblem(new Response(null, { status: 503 }))).status).toBe(503)
    expect((await parseProblem(problem('not json {', 500))).type).toBe('about:blank')
    expect((await parseProblem(problem('[1,2]', 500))).type).toBe('about:blank')
  })

  it('reads at most 64 KiB: an oversize body is not parsed', async () => {
    const big = JSON.stringify({ type: 'https://example.com/big', title: 'x', pad: 'a'.repeat(70 * 1024) })
    const p = await parseProblem(problem(big, 500))
    expect(p.type).toBe('about:blank')
    expect(p.status).toBe(500)
  })

  it('lets the HTTP status win over a status in the body', async () => {
    const p = await parseProblem(problem({ type: 'https://example.com/x', title: 't', status: 200 }, 409))
    expect(p.status).toBe(409)
  })

  it('also accepts a +json suffix media type with parameters', async () => {
    const p = await parseProblem(problem({ type: 'https://example.com/x', title: 't' }, 400, 'application/problem+json; charset=utf-8'))
    expect(p.type).toBe('https://example.com/x')
  })
})

describe('parseProblem: safety', () => {
  it('keeps HTML in detail as text (it is never markup: the caller interpolates it as text)', async () => {
    const p = await parseProblem(problem({ title: 't', detail: '<img src=x onerror=alert(1)>' }, 400))
    expect(p.detail).toBe('<img src=x onerror=alert(1)>')
  })

  it('links type and instance only when safeHref accepts them', async () => {
    const bad = await parseProblem(problem({ type: 'javascript:alert(1)', title: 't', instance: 'javascript:alert(2)' }, 400))
    expect(bad.typeHref).toBeUndefined()
    expect(bad.instanceHref).toBeUndefined()
    const good = await parseProblem(problem({ type: 'https://example.com/probs/a', title: 't', instance: 'https://example.com/i/1' }, 400))
    expect(good.typeHref).toBe('https://example.com/probs/a')
    expect(good.instanceHref).toBe('https://example.com/i/1')
  })

  it('ignores members of the wrong type', async () => {
    const p = await parseProblem(problem({ type: 5, title: { a: 1 }, detail: 7, instance: false }, 418, 'application/problem+json'))
    expect(p).toMatchObject({ type: 'about:blank', status: 418 })
    expect(p.detail).toBeUndefined()
  })
})

describe('describeProblem', () => {
  const known = {
    'https://example.com/probs/out-of-credit': { sentence: 'You need more credit for that.', next: 'Add credit, then try again.' },
    'https://example.com/probs/no-next': { sentence: 'That is not allowed.' },
  }

  it('maps a known type to a plain sentence and a next step', () => {
    expect(describeProblem({ type: 'https://example.com/probs/out-of-credit', title: 'T', status: 403, extensions: {} }, { known })).toEqual({
      sentence: 'You need more credit for that.',
      next: 'Add credit, then try again.',
    })
  })

  it('omits next when the table gives none', () => {
    expect(describeProblem({ type: 'https://example.com/probs/no-next', title: 'T', status: 403, extensions: {} }, { known })).toEqual({ sentence: 'That is not allowed.' })
  })

  it('uses the title and no next step for an unknown type', () => {
    expect(describeProblem({ type: 'https://example.com/unknown', title: 'Something else.', status: 500, extensions: {} }, { known })).toEqual({ sentence: 'Something else.' })
  })

  it('never returns a raw code or an empty sentence', () => {
    expect(describeProblem({ type: 'about:blank', title: '', status: 500, extensions: {} }, { known }).sentence.length).toBeGreaterThan(0)
  })
})

describe('matchProblem and the keys of a first-party API', () => {
  const known = {
    conflict: { sentence: 'That conflicts with what is stored.', next: 'Reload and check.' },
    '404': { sentence: 'That is gone.', next: 'Reload the list.' },
    'https://example.com/probs/specific': { sentence: 'The specific case.' },
  }
  /** A problem as our own APIs answer: `about:blank`, the case named in an extension member. */
  const own = (extensions: Record<string, unknown>, status = 409) => ({ type: 'about:blank', title: 'Conflict', status, extensions })

  // Our own APIs name the case in `code` (link-in-bio, chain-payments) or `error` (content hub, indexer).
  it('finds a row by the extension `code`, then by `error`', () => {
    expect(matchProblem(own({ code: 'conflict' }), known)?.sentence).toBe('That conflicts with what is stored.')
    expect(matchProblem(own({ error: 'conflict' }), known)?.sentence).toBe('That conflicts with what is stored.')
  })

  // A gateway or proxy answers without any code, so the status is the last key tried.
  it('finds a row by the HTTP status when no code matches', () => {
    expect(matchProblem(own({ code: 'other' }, 404), known)?.sentence).toBe('That is gone.')
  })

  // Most specific first: a type URI beats a code, which beats the status.
  it('prefers the type over the code, and a code over the status', () => {
    expect(matchProblem({ ...own({ code: 'conflict' }), type: 'https://example.com/probs/specific' }, known)?.sentence).toBe('The specific case.')
    expect(matchProblem(own({ code: 'conflict' }, 404), known)?.sentence).toBe('That conflicts with what is stored.')
  })

  // A server-controlled code must not reach `Object.prototype` members of the caller's table.
  it('never takes a prototype member as a key', () => {
    expect(matchProblem(own({ code: '__proto__' }, 418), known)).toBeUndefined()
    expect(matchProblem(own({ code: 'constructor' }, 418), known)).toBeUndefined()
    expect(matchProblem({ type: 'about:blank', title: '', status: 418, extensions: { code: 'toString' } }, known)).toBeUndefined()
  })

  // The extension members are unvalidated JSON: a number is not a key.
  it('ignores a code that is not text', () => {
    expect(matchProblem(own({ code: 7 }, 418), known)).toBeUndefined()
  })

  // The renderer on top of the matcher: the row's words, or the problem's own title when nothing matches.
  it('describeProblem uses the code and falls back to the title', () => {
    expect(describeProblem(own({ code: 'conflict' }), { known })).toEqual({ sentence: 'That conflicts with what is stored.', next: 'Reload and check.' })
    expect(describeProblem(own({ code: 'nothing' }, 418), { known })).toEqual({ sentence: 'Conflict' })
  })
})
