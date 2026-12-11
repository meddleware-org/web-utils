// Bounded body reads: a response body is read with a size cap before it is parsed, so an oversized reply fails with a clear message instead of
// filling memory. Kept apart from `fetch.ts` so the problem-details parser can use it without an import cycle.

/**
 * Read a response body as UTF-8 text, refusing more than `maxBytes`. A declared `Content-Length` over the cap fails before any byte
 * is read; a body that grows past it is cancelled.
 * @param res - the response
 * @param maxBytes - the most bytes to accept
 * @param label - what to call the body in the error message
 * @returns the body decoded as UTF-8 (an empty string when there is no body)
 */
export async function readBoundedText(res: Response, maxBytes: number, label: string): Promise<string> {
  const tooLarge = (): Error => new Error(`${label} is larger than ${Math.round(maxBytes / 1024)} KiB; refusing to read it.`)
  // The declared length is checked first so an honest oversized body is refused without reading a byte; a missing header gives 0 and passes.
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined)
    throw tooLarge()
  }
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    // The declared length can lie or be absent (chunked), so the bytes actually read are counted too.
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw tooLarge()
      }
      chunks.push(value)
    }
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      throw new Error(`${label} timed out while reading.`, { cause: e })
    }
    throw e
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/**
 * {@link readBoundedText}, then `JSON.parse`; invalid JSON rejects with a message naming `label`.
 * @param res - the response
 * @param maxBytes - the most bytes to accept
 * @param label - what to call the body in the error messages
 * @returns the parsed JSON, as `unknown`
 */
export async function readBoundedJson(res: Response, maxBytes: number, label: string): Promise<unknown> {
  const text = await readBoundedText(res, maxBytes, label)
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new Error(`${label} is not valid JSON.`, { cause: e })
  }
}
