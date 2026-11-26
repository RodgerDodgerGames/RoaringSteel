/**
 * Spotlight (useSpotlight.js)
 *
 * What the Plan view shows when players are picked out in the selector above
 * the legend (the map store's `spotlitIds`). The Plan view with every town,
 * river and line on it is busy, and one player's network is hard to pick out
 * of it; picking players out keeps theirs clear and fades the rest back,
 * the way pointing at a demand card fades every town but its own:
 * - their track stays at full strength, and other players' fades;
 * - so do the towns on their network (dots, names and commodity icons), and
 *   every other town fades; their towns' names show even where the Plan
 *   view's layout had no room for them;
 * - the track they built on their last turn is lit up, so what they just did
 *   stands out;
 * - their trains are ringed where they stand, and other trains fade;
 * - the names of rivers and lakes fade too.
 *
 * Nobody picked out is the Plan view as it always looks: nothing fades. The
 * Build view never fades anything: it is for laying track.
 *
 * The working out is in pure functions, so it can be tested without a map.
 * `useSpotlight` puts them together from the stores for the parts of the map
 * that draw it: the towns (useTowns.js), the track (useBuildTrack.js) and
 * the trains (trainMarkers.js).
 *
 * @module composables/map/useSpotlight
 */

import { computed } from 'vue'
import { useMapStore } from '@/stores/map'
import { usePlayerStore } from '@/stores/players'
import { useGameStore } from '@/stores/game'
import { useTownsStore } from '@/stores/towns'
import { useTrackStore } from '@/stores/track'
import { useNetworkStore } from '@/stores/network'
import { useHistoryStore } from '@/stores/history'
import { townKey } from '@/composables/network'
import { PLAN_VIEW } from '@/composables/map/mapViews'

/**
 * The towns on some players' networks: those their own track has a point
 * on, which is what joins a town to a network (see network.js).
 * @param {Map<string, Array<{ownerId: number}>>} adjacency - The network's
 *   edges out of each point, by point key (see `buildNetwork`)
 * @param {Array<Object>} towns - Every town
 * @param {Set<number>} ownerIds - The players, by id
 * @returns {Set<string>} The towns' ids (`msa` codes)
 */
export function networkTownIds(adjacency, towns, ownerIds) {
  return new Set(
    towns
      .filter((town) => adjacency.get(townKey(town))?.some((edge) => ownerIds.has(edge.ownerId)))
      .map((town) => town.msa)
  )
}

/**
 * The round a player last had a turn in: this round if they hold the turn
 * now, so what they have built so far shows, or else the round of their
 * last turn in the history. Every turn goes into the history as it ends,
 * even one where nothing was done (see the history store), so a turn that
 * built nothing is not mistaken for the one before it.
 * @param {number} playerId - The player
 * @param {Object} game
 * @param {number|undefined} game.activeId - Who holds the turn
 * @param {number} game.round - The round being played
 * @param {Array<{playerId: number, round: number}>} game.turns - The turn
 *   history, oldest first
 * @returns {number|null} The round, or null if they have not had a turn yet
 */
export function latestTurnRound(playerId, { activeId, round, turns }) {
  if (playerId === activeId) return round
  return turns.findLast((turn) => turn.playerId === playerId)?.round ?? null
}

/**
 * The sections of track some players built on their last turn (see
 * `latestTurnRound`): each player's sections from the round of their last
 * turn. In the second building round the last player builds twice running,
 * both turns in one round, and both are lit up: they are one stretch of play.
 * @param {Array<{id: number, ownerId: number, turn: number}>} segments -
 *   Every section of track (see the track store; `turn` is its round)
 * @param {Set<number>} ownerIds - The players, by id
 * @param {Function} roundOf - (playerId) => the round of their last turn,
 *   or null
 * @returns {Set<number>} The sections' ids
 */
export function latestSegmentIds(segments, ownerIds, roundOf) {
  const rounds = new Map([...ownerIds].map((id) => [id, roundOf(id)]))
  return new Set(
    segments
      .filter(({ ownerId, turn }) => rounds.has(ownerId) && rounds.get(ownerId) === turn)
      .map(({ id }) => id)
  )
}

/**
 * What the Plan view picks out right now, for the parts of the map that draw
 * it: null when nothing is picked out (nobody chosen, or the Build view),
 * otherwise `{owners, townIds, latestIds}` — the players picked out, the
 * towns on their networks, and the sections of track they built on their
 * last turn. Players who have since left the game (a game loaded with other
 * players) are not counted.
 * @returns {import('vue').ComputedRef<Object|null>}
 */
export function useSpotlight() {
  const mapStore = useMapStore()
  const playerStore = usePlayerStore()
  const gameStore = useGameStore()
  const townsStore = useTownsStore()
  const trackStore = useTrackStore()
  const networkStore = useNetworkStore()
  const historyStore = useHistoryStore()

  return computed(() => {
    if (mapStore.viewMode !== PLAN_VIEW) return null
    const playing = new Set(playerStore.players.map(({ id }) => id))
    const owners = new Set(mapStore.spotlitIds.filter((id) => playing.has(id)))
    if (owners.size === 0) return null

    const game = {
      activeId: playerStore.activePlayer?.id,
      round: gameStore.turn,
      turns: historyStore.turns
    }
    return {
      owners,
      townIds: networkTownIds(networkStore.network.adjacency, townsStore.towns, owners),
      latestIds: latestSegmentIds(trackStore.segments, owners, (id) => latestTurnRound(id, game))
    }
  })
}
