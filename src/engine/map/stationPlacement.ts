import * as THREE from 'three'
import type {StationModelFamily} from './stationModelCatalogue'
import type {StationRepresentation} from './stationModelCatalogue'

/** Authoritative per-node placement in site-local metres (X east, Y up,
 * Z south), shared by landmarks, labels and traffic. Written by the
 * landmark module, read by everyone else. World positions never move with
 * the camera or LOD: only node data, terrain or configuration changes them. */
export type StationPlacement = {
  id: string
  /** Sculpture family, or null for marker-only nodes. */
  family: StationModelFamily | null
  /** Mount-base contact in site-local metres (rendered terrain or policy). */
  ground: THREE.Vector3
  /** Antenna-tip anchor: default packet launch/arrival point. */
  tip: THREE.Vector3
  /** Label anchor position. */
  label: THREE.Vector3
  /** Current representation: GLB LOD or native marker. */
  representation: StationRepresentation
}

const placements = new Map<string, StationPlacement>()
let version = 0

/** Replace the whole registry after a landmark commit. */
export function setStationPlacements(list: StationPlacement[]) {
  placements.clear()
  for (const placement of list) placements.set(placement.id, placement)
  version++
}

export function getStationPlacement(id: string): StationPlacement | undefined {
  return placements.get(id)
}

/** Monotonic commit counter for change detection. */
export function stationPlacementVersion(): number {
  return version
}

export function clearStationPlacements() {
  placements.clear()
  version++
}
