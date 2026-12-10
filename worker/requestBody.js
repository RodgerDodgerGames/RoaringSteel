/**
 * Reading a request's body safely (requestBody.js)
 *
 * Anyone can post to the Worker's endpoints, so none of them reads a body
 * without a limit: someone could otherwise make the Worker take in as much
 * as they liked. Shared by the game stats (stats.js), the player reports
 * (reports.js) and GitHub's notices about them (reportHook.js).
 *
 * @module worker/requestBody
 */

/**
 * The body of a request, read only up to a limit: a body that says how
 * long it is is judged by that first, and one that doesn't is read in
 * pieces until it runs past the limit.
 * @param {Request} request - The request
 * @param {number} limit - The most bytes to read
 * @returns {Promise<Uint8Array|null>} The body, or null if it is too big
 */
export async function readLimited(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) return null
  if (!request.body) return new Uint8Array(0)
  const reader = request.body.getReader()
  const pieces = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    pieces.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const piece of pieces) {
    bytes.set(piece, at)
    at += piece.byteLength
  }
  return bytes
}
