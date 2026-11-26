/**
 * Spotlight Tests
 *
 * What the Plan view keeps clear when players are picked out: the towns on
 * their networks, and the track they built on their last turn.
 */

import { describe, it, expect } from 'vitest'
import { networkTownIds, latestTurnRound, latestSegmentIds } from '@/composables/map/useSpotlight'
import { buildNetwork } from '@/composables/network'

const town = (msa, lon) => ({ msa, name: msa, lat: 0, lon })
const towns = [town('A', 0), town('B', 1), town('C', 2), town('D', 3)]
const point = (lng) => ({ lat: 0, lng })

describe('useSpotlight', () => {
  describe('networkTownIds', () => {
    // Player 1 runs A–B; player 2 runs B–C; nobody reaches D
    const segments = [
      { id: 1, ownerId: 1, coordinates: [point(0), point(1)] },
      { id: 2, ownerId: 2, coordinates: [point(1), point(2)] }
    ]
    const { adjacency } = buildNetwork(segments, towns)

    it("should give the towns a player's own track reaches", () => {
      expect(networkTownIds(adjacency, towns, new Set([1]))).toEqual(new Set(['A', 'B']))
    })

    it("should give every picked player's towns together", () => {
      expect(networkTownIds(adjacency, towns, new Set([1, 2]))).toEqual(new Set(['A', 'B', 'C']))
    })

    it('should give no towns for a player with no track', () => {
      expect(networkTownIds(adjacency, towns, new Set([3]))).toEqual(new Set())
    })
  })

  describe('latestTurnRound', () => {
    const turns = [
      { playerId: 1, round: 3 },
      { playerId: 2, round: 3 },
      { playerId: 1, round: 4 }
    ]

    it('should give the round of their last turn in the history', () => {
      expect(latestTurnRound(1, { activeId: 2, round: 4, turns })).toBe(4)
      expect(latestTurnRound(2, { activeId: 1, round: 5, turns })).toBe(3)
    })

    it('should give this round to the player who holds the turn', () => {
      expect(latestTurnRound(2, { activeId: 2, round: 4, turns })).toBe(4)
    })

    it('should give nothing to a player who has not had a turn', () => {
      expect(latestTurnRound(3, { activeId: 1, round: 0, turns: [] })).toBeNull()
    })
  })

  describe('latestSegmentIds', () => {
    const segments = [
      { id: 1, ownerId: 1, turn: 2 },
      { id: 2, ownerId: 1, turn: 3 },
      { id: 3, ownerId: 1, turn: 3 },
      { id: 4, ownerId: 2, turn: 3 },
      { id: 5, ownerId: 2, turn: 1 }
    ]

    it("should give each picked player's sections from the round of their last turn", () => {
      const roundOf = (id) => ({ 1: 3, 2: 1 })[id]

      expect(latestSegmentIds(segments, new Set([1, 2]), roundOf)).toEqual(new Set([2, 3, 5]))
    })

    it('should give none of the players not picked out', () => {
      expect(latestSegmentIds(segments, new Set([2]), () => 3)).toEqual(new Set([4]))
    })

    it('should give none to a player whose last turn built nothing', () => {
      // Player 1's last turn was round 4, when they built no track
      expect(latestSegmentIds(segments, new Set([1]), () => 4)).toEqual(new Set())
    })

    it('should give none to a player who has not had a turn', () => {
      expect(latestSegmentIds(segments, new Set([1]), () => null)).toEqual(new Set())
    })
  })
})
