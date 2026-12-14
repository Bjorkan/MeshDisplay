/**
 * Shared station anchor contract (PR4).
 *
 * One authoritative source for ground, antenna, label and focus anchors
 * so links, pulses, labels and the camera never use diverging hard-coded
 * offsets. Unknown installation heights stay unknown: `antennaAglM` is
 * null unless a configured or measured value exists. `Node` carries no
 * height today, so all anchors derive from sampled terrain plus explicit
 * role defaults documented below.
 */

export type StationRole = 'repeater' | 'observer' | 'room-server' | 'unknown'

export type StationAnchors = {
  /** Legacy scene Y of the terrain surface under the station foot. */
  groundY: number
  /** Antenna height above ground in metres; null when unknown. */
  antennaAglM: number | null
  /** How the ground height was sourced. */
  heightSource: 'rendered' | 'legacy-grid' | 'unknown'
}

export function unknownAnchors(groundY: number): StationAnchors {
  return {groundY, antennaAglM: null, heightSource: 'unknown'}
}

/**
 * Drawn mast height in legacy units by role. Marker scale, not a physical
 * model: at regional zoom a true-scale mast would be sub-pixel, so the
 * marker stays readable and the emitter anchor below stays consistent
 * with link endpoints. Meter-scale models arrive with close-up LOD.
 */
export function drawnMastHeight(kind: string): number {
  if (kind === 'observer') return 0.8
  if (kind === 'room') return 0.55
  return 1.3
}

/** Legacy scene Y of the emitter: where arcs start and pulses sit. */
export function emitterY(anchors: Pick<StationAnchors, 'groundY'>, kind: string): number {
  return anchors.groundY + drawnMastHeight(kind) + 0.05
}
