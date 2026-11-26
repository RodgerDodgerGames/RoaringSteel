/**
 * Bot Kinds (botKinds.js)
 *
 * The kinds of computer player a game can have. Each plays the same turn
 * (see composables/bot/useBot.js) and differs only in how it lays out track:
 * - Standard: searches the grid for a line to a town, skirting dear ground
 *   (see botPathfinder.js).
 * - Fast: builds straight to the town, paying whatever the ground costs, and
 *   searches only where a straight line breaks a build rule (see
 *   botStraightLine.js). Quicker to work out, and shorter for its train.
 *
 * Both weigh up their demands by what straight lines to the towns would
 * cost, as a person sizes up a map by eye (see `straightCosts` in
 * botStraightLine.js), and search only for the line they are about to build.
 *
 * Each kind has the label its toggle shows on the setup screen, and the name
 * its players are given, followed by a number ("Bot 1", "Fast Bot 2").
 *
 * The Standard bot's `routeGreed` sets how hard its search presses toward
 * the town it is building to (see `costField` in botPathfinder.js). At 1 it
 * finds the cheapest line there is, looking over much of the board to be
 * sure of it — better than people build, and slow. Higher, it settles for
 * the first line that gets there, skirting the big obstacles but not every
 * hill: less searching, and track that costs a little more, as a person's
 * does. The line may cost up to `routeGreed` times the cheapest, though in
 * practice it costs far less than that over.
 *
 * Its `searchLimit` is how much searching it does before giving a town up
 * for the turn: `perCell` cells for each cell of the straight way there, and
 * at least `atLeast`. Weighing demands by straight line cannot tell a town
 * walled off by other players' track from any other, and the search for
 * one would otherwise go over every cell it could reach, every turn. Set
 * well above what lines take (measured on BosWash, 2026-11-26: half of them
 * under 25 cells a cell, the most 366 and 38,000 in all), so it only ever
 * stops a search that was not going to get there.
 *
 * @module config/botKinds
 */

export const BOT_KINDS = Object.freeze({
  standard: Object.freeze({
    label: 'Standard',
    name: 'Bot',
    routeGreed: 3,
    searchLimit: Object.freeze({ perCell: 1000, atLeast: 50000 })
  }),
  fast: Object.freeze({ label: 'Fast', name: 'Fast Bot' })
})

/** The kind a computer player is unless told otherwise */
export const DEFAULT_BOT_KIND = 'standard'

/**
 * A kind of computer player, or the default for anything that is not one —
 * a save from before there were kinds, or a damaged one.
 * @param {*} kind - What was given
 * @returns {string} A key of BOT_KINDS
 */
export function botKindOr(kind) {
  return Object.hasOwn(BOT_KINDS, kind) ? kind : DEFAULT_BOT_KIND
}
