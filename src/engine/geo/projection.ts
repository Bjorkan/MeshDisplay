import {offsetKm} from '../../shared/geo'
import type {Node, Snapshot} from '../../shared/types'

/**
 * Scene placement for a node on the current flat-grid approximation.
 *
 * X is kilometres east of the site centre, Z is kilometres south (so north
 * is -Z, matching the Three.js default camera orientation), Y is up on the
 * ground plane. Real terrain anchoring, vertical exaggeration policy and a
 * floating origin arrive with M2 (docs/ROADMAP.md section 7.1); this module
 * is the seam they plug into.
 */
export function position(n: Node, site: Snapshot['site']): [number, number, number] {
  const {eastKm, northKm} = offsetKm(n, site)
  return [eastKm, 0, -northKm]
}
