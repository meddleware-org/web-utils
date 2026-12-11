/**
 * Tests for the bounded network reads (`src/fetch.ts`): `fetchJson` asks anonymously and strictly, times out, caps the body size, and
 * names the request in every failure; `readBoundedText` refuses a body by its declared length and by its actual size. The fetch is always a
 * stand-in, so no test touches the network.
 */
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_MAX_JSON_BYTES, HttpError, describeUrl, fetchJson, fetchWithTimeout, readBoundedJson, readBoundedText } from '../src/fetch.js'

/** A JSON response for a stand-in fetch. */
const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init })

describe('fetchJson', () => {
  it('asks for JSON without credentials or cache, and returns the parsed body', async () => {
    const fetcher = vi.fn(async () => json({ ok: 1 }))
    expect(await fetchJson('https://x.test/a', { fetcher: fetcher as unknown as typeof fetch })).toEqual({ ok: 1 })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://x.test/a')
    expect(init.credentials).toBe('omit')
    expect(init.cache).toBe('no-cache')
    expect((init.headers as Record<string, string>).accept).toBe('application/json')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('merges extra headers over the default and passes other init through', async () => {
    const fetcher = vi.fn(async () => json({}))
    await fetchJson('/x', { fetcher: fetcher as unknown as typeof fetch, init: { headers: { 'x-a': '1' }, method: 'GET' } })
    const init = (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init.headers).toEqual({ accept: 'application/json', 'x-a': '1' })
  })

  // The problem document (RFC 9457) the server sent is on the error, so a tool can show a sentence and a next step and not only the status.
  it('attaches the RFC 9457 problem of a failed response to the error', async () => {
    const body = JSON.stringify({ type: 'about:blank', title: 'Too Many Requests', status: 429, detail: 'slow down', retryAfter: 30 })
    const fetcher = (async () => new Response(body, { status: 429, headers: { 'content-type': 'application/problem+json' } })) as typeof fetch
    const e = await fetchJson('https://x.test/a', { fetcher }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(HttpError)
    const problem = (e as HttpError).problem
    expect(problem).toMatchObject({ type: 'about:blank', title: 'Too Many Requests', status: 429, detail: 'slow down' })
    // An extension member the API sends rides along for the caller to read.
    expect(problem?.extensions.retryAfter).toBe(30)
  })

  // A proxy's HTML page, an empty body or text is not a problem document: the error still carries a safe fallback.
  it('falls back to the status phrase when the failure body is not a problem document', async () => {
    const fetcher = (async () => new Response('<html>bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } })) as typeof fetch
    const e = (await fetchJson('https://x.test/a', { fetcher }).catch((x: unknown) => x)) as HttpError
    expect(e.status).toBe(502)
    expect(e.problem).toMatchObject({ type: 'about:blank', status: 502, title: 'Bad Gateway' })
    expect(e.problem?.detail).toBeUndefined()
  })

  // The status is on the error so a caller can tell a 404 (nothing there) from a 503 (try again).
  it('rejects a non-2xx response with the status', async () => {
    const fetcher = (async () => new Response('down', { status: 503 })) as typeof fetch
    const e = await fetchJson('/x', { fetcher }).catch((err: unknown) => err)
    expect(e).toBeInstanceOf(HttpError)
    expect((e as HttpError).status).toBe(503)
    expect((e as HttpError).message).toBe('HTTP 503')
  })

  // An HTML error page served with a 200 is the usual cause; the message must name the request, not just say "Unexpected token <".
  it('names the URL when the body is not JSON', async () => {
    const fetcher = (async () => new Response('<html>', { status: 200 })) as typeof fetch
    await expect(fetchJson('/x', { fetcher })).rejects.toThrow('/x is not valid JSON.')
    // An absolute address is named by its origin only.
    await expect(fetchJson('https://api.example.com/v1/list', { fetcher })).rejects.toThrow('https://api.example.com is not valid JSON.')
  })

  // The echo check (CONF lens): an address that carries a user name, a password, a token in the path and a key in the query must not
  // appear in any failure message, whichever way the request fails.
  it('never repeats a credential in the address when a request fails', async () => {
    const secret = 'https://alice:hunter2@api.example.com/t0ken-abc123/list?apikey=KEY456#frag789'
    const parts = ['alice', 'hunter2', 't0ken-abc123', 'KEY456', 'frag789']
    const messages: string[] = []
    // Four ways to fail: not JSON, too large, a status, and a deadline that passes.
    const bad = (async () => new Response('<html>', { status: 200 })) as typeof fetch
    const big = (async () => new Response('x'.repeat(2048), { status: 200 })) as typeof fetch
    const hung = ((_u: string, init: RequestInit) =>
      new Promise((_r, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
      })) as unknown as typeof fetch
    for (const [fetcher, extra] of [[bad, {}], [big, { maxBytes: 1024 }], [hung, { timeoutMs: 5 }]] as const) {
      try {
        await fetchJson(secret, { fetcher, ...extra })
      } catch (e) {
        messages.push(String((e as Error).message))
      }
    }
    expect(messages).toHaveLength(3)
    for (const m of messages) for (const part of parts) expect(m).not.toContain(part)
    // The origin is still there, so the message says which service.
    for (const m of messages) expect(m).toContain('https://api.example.com')
  })

  it('describes an address by its origin, a plain path without its query, and anything else as the request', () => {
    expect(describeUrl('https://u:p@host.example:8443/a/b?c=d#e')).toBe('https://host.example:8443')
    expect(describeUrl('/api/x?token=1#f')).toBe('/api/x')
    // A scheme-less authority could hold a user name, and a protocol-relative address a host: neither is repeated.
    expect(describeUrl('u:p@host/path')).toBe('the request')
    expect(describeUrl('//host/path')).toBe('the request')
    expect(describeUrl('')).toBe('the request')
  })

  it('times out with a message naming the request', async () => {
    // A fetch that never answers and rejects with the signal's own reason when the deadline passes, as a real fetch does.
    const fetcher = ((_u: string, init: RequestInit) =>
      new Promise((_r, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
      })) as unknown as typeof fetch
    // 20 ms rounds to "0s" in the message: the unit is whole seconds because real timeouts are seconds.
    await expect(fetchJson('/slow', { fetcher, timeoutMs: 20 })).rejects.toThrow('/slow timed out after 0s.')
  })

  it('uses the global fetch looked up at call time, so a test can replace it', async () => {
    const saved = globalThis.fetch
    globalThis.fetch = (async () => json({ replaced: true })) as typeof fetch
    try {
      expect(await fetchJson('/x')).toEqual({ replaced: true })
    } finally {
      globalThis.fetch = saved
    }
  })

  it('caps the body at 1 MiB by default, and lifts the cap only when asked', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(DEFAULT_MAX_JSON_BYTES) })
    const fetcher = async () => new Response(big)
    await expect(fetchJson('/big', { fetcher })).rejects.toThrow(/larger than 1024 KiB/)
    expect(await fetchJson('/big', { fetcher, maxBytes: Infinity })).toMatchObject({ pad: expect.any(String) })
  })

  it('can refuse a body above a cap', async () => {
    const fetcher = (async () => json({ pad: 'x'.repeat(5000) })) as typeof fetch
    await expect(fetchJson('/big', { fetcher, maxBytes: 1024 })).rejects.toThrow(/larger than 1 KiB/)
    expect(await fetchJson('/big', { fetcher, maxBytes: 1024 * 1024 })).toMatchObject({ pad: expect.any(String) })
  })
})

describe('fetchWithTimeout', () => {
  // Only a timeout is reworded; a DNS or connection failure keeps its own error so the caller sees the real cause.
  it('passes other failures through untouched', async () => {
    const boom = new Error('network down')
    await expect(fetchWithTimeout((async () => Promise.reject(boom)) as typeof fetch, '/x', {}, 1000, 'thing')).rejects.toBe(boom)
  })
})

describe('bounded reads', () => {
  it('refuses a declared length over the cap before reading', async () => {
    const res = new Response('x', { headers: { 'content-length': '5000' } })
    await expect(readBoundedText(res, 1024, 'the list')).rejects.toThrow('the list is larger than 1 KiB; refusing to read it.')
  })

  it('cancels a body that grows past the cap', async () => {
    // No content-length and an endless body: only counting the bytes as they arrive can stop it.
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(600))
      },
    })
    await expect(readBoundedText(new Response(stream), 1024, 'the list')).rejects.toThrow(/larger than 1 KiB/)
  })

  it('reads text and JSON within the cap, and reports invalid JSON by name', async () => {
    expect(await readBoundedText(new Response('héllo'), 1024, 'x')).toBe('héllo')
    expect(await readBoundedJson(new Response('{"a":1}'), 1024, 'x')).toEqual({ a: 1 })
    await expect(readBoundedJson(new Response('nope'), 1024, 'the thing')).rejects.toThrow('the thing is not valid JSON.')
    expect(await readBoundedText(new Response(null), 1024, 'x')).toBe('')
  })
})
