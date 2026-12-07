/**
 * Image Pixels, for the Board Builder (scripts/boards/imagePixels.mjs)
 *
 * The board builder's stand-in for composables/setup/imagePixels.js, which
 * decodes images with the browser's own canvas. Node has no canvas, so this
 * decodes them with pngjs instead. The builder swaps it in for the game's
 * module (see build-boards.mjs); nothing else in the setup changes.
 *
 * Every image the setup reads is a PNG: the elevation tiles and the land
 * cover pictures. pngjs reads the stored colors as they are, with no color
 * space conversion, which is what the browser version asks its canvas for
 * too: the colors are data (heights, land cover classes), not a picture.
 *
 * @module scripts/boards/imagePixels
 */

import { PNG } from 'pngjs'
import { fetchWithTimeout } from '@/composables/utils'

/**
 * Fetches a PNG and returns its pixels, as the game's version does.
 * @param {string} url - The image
 * @param {Object} options
 * @param {number} options.timeoutMs - Ceiling for the download
 * @returns {Promise<{width: number, height: number, data: Uint8ClampedArray}>}
 *   The pixels, four bytes each (red, green, blue, alpha), row by row from the
 *   top left
 */
export async function fetchImagePixels(url, { timeoutMs }) {
  const response = await fetchWithTimeout(url, { timeoutMs })
  if (!response.ok) {
    throw new Error(`Image request responded ${response.status}`)
  }
  const blob = await response.blob()
  const png = PNG.sync.read(Buffer.from(await blob.arrayBuffer()))
  return {
    width: png.width,
    height: png.height,
    data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length)
  }
}
