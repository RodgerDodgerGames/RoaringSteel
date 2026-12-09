/**
 * Board Builder Request Helper Tests (scripts/boards/requests.mjs)
 *
 * The builder's stand-ins for the game's request helpers send each request
 * to the network once, with no time limit or tries of their own, so the
 * network's patience isn't cut short (#213); everything else in the game's
 * utils.js passes through as it is.
 */

import { afterEach, describe, it, expect, vi } from 'vitest'
import * as gameUtils from '@/composables/utils'
import {
  RequestError,
  fetchWithRetries,
  fetchWithTimeout,
  mapWithConcurrency
} from '../../../scripts/boards/requests.mjs'

describe("the builder's request helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('ask the network once, taking its answer as the last word, failure or not', async () => {
    const fetch = vi.fn(async () => new Response('busy', { status: 503 }))
    vi.stubGlobal('fetch', fetch)

    const response = await fetchWithRetries('https://data.test/a', {
      timeoutMs: 15000,
      attempts: 3
    })
    expect(response.status).toBe(503)
    expect(await response.text()).toBe('busy')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('set no time limit of their own', async () => {
    vi.useFakeTimers()
    let answer
    vi.stubGlobal('fetch', () => new Promise((resolve) => (answer = resolve)))

    const pending = fetchWithTimeout('https://data.test/slow', { timeoutMs: 10 })
    // Long past the game's limit, it is still waiting rather than failed
    await vi.advanceTimersByTimeAsync(60000)
    answer(new Response('{"ok":true}'))
    expect(await (await pending).json()).toEqual({ ok: true })
    vi.useRealTimers()
  })

  it("pass the rest of the game's helpers on as they are", () => {
    expect(mapWithConcurrency).toBe(gameUtils.mapWithConcurrency)
    expect(RequestError).toBe(gameUtils.RequestError)
    expect(fetchWithRetries).not.toBe(gameUtils.fetchWithRetries)
  })
})
