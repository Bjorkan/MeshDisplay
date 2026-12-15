/** Fixed world-size catalogue for the MeshDisplay station sculptures.
 *
 * The sculptures are permanent geographical landmarks: repeater, room server
 * and companion stand 180 m tall, the observer accessory 90 m. These world
 * heights are deliberate illustrative monument sizes, not measured radio
 * hardware, and they never change with the camera. Only the representation
 * (GLB LOD or native marker) follows the projected screen size.
 *
 * Runtime GLBs live under `public/models/retro/`.
 * The canonical build manifest is `assets/models/retro/manifest.json`. Anchors are
 * GLB Y-up metres with mount_base at the ground contact.
 */

export const STATION_MODEL_BASE_URL = '/models/retro'

export type StationModelFamily = 'repeater' | 'room_server' | 'companion' | 'observer'

export const STATION_MODEL_FAMILIES: readonly StationModelFamily[] = [
  'repeater',
  'room_server',
  'companion',
  'observer',
]

export type LodIndex = 0 | 1 | 2

/** Reference asset height in metres (identical in all LODs of a family). */
export const STATION_REFERENCE_HEIGHT_M: Record<StationModelFamily, number> = {
  repeater: 2.0,
  room_server: 2.0,
  companion: 2.0,
  observer: 1.0,
}

/** Displayed world height in metres. Deliberate monument sizes; tune only by
 * explicit configuration, never automatically from the camera. */
export const STATION_WORLD_HEIGHT_M: Record<StationModelFamily, number> = {
  repeater: 180,
  room_server: 180,
  companion: 180,
  observer: 90,
}

/** Focus distance multiplier relative to the previous 75 m monument.
 * Only explicit station focus uses this; ordinary zoom never rescales assets. */
export const STATION_FOCUS_SCALE = STATION_WORLD_HEIGHT_M.repeater / 75

/** Uniform instance scale per family: world height over reference height. */
export function stationScale(family: StationModelFamily): number {
  return STATION_WORLD_HEIGHT_M[family] / STATION_REFERENCE_HEIGHT_M[family]
}

/** Projected-extent thresholds in CSS pixels, consistent across device pixel
 * ratios. Below MARKER_ONLY_PX only the native marker shows; otherwise the
 * coarsest LOD that still reads well is used. */
export const STATION_MARKER_ONLY_PX = 8
export const STATION_LOD2_MAX_PX = 32
export const STATION_LOD1_MAX_PX = 64

/** Hysteresis band: promote above boundary + HYSTERESIS, demote below
 * boundary - HYSTERESIS, so a hovering extent never oscillates. */
export const STATION_LOD_HYSTERESIS = 0.15

export type StationRepresentation = 'marker' | 2 | 1 | 0

/** Nominal LOD for a projected extent without hysteresis. */
export function nominalLod(extentPx: number): StationRepresentation {
  if (!Number.isFinite(extentPx) || extentPx < STATION_MARKER_ONLY_PX) return 'marker'
  if (extentPx < STATION_LOD2_MAX_PX) return 2
  if (extentPx < STATION_LOD1_MAX_PX) return 1
  return 0
}

/** Hysteretic LOD step from the previous representation. Stays while inside
 * the band, promotes 15% above a boundary, demotes 15% below it. */
export function nextRepresentation(
  previous: StationRepresentation,
  extentPx: number,
): StationRepresentation {
  const h = STATION_LOD_HYSTERESIS
  const up = (b: number) => b * (1 + h)
  const down = (b: number) => b * (1 - h)
  if (!Number.isFinite(extentPx)) return 'marker'
  switch (previous) {
    case 'marker':
      return extentPx >= up(STATION_MARKER_ONLY_PX) ? nominalLod(extentPx) : 'marker'
    case 2:
      if (extentPx < down(STATION_MARKER_ONLY_PX)) return 'marker'
      if (extentPx >= up(STATION_LOD2_MAX_PX)) return nominalLod(extentPx)
      return 2
    case 1:
      if (extentPx < down(STATION_LOD2_MAX_PX)) return nominalLod(extentPx)
      if (extentPx >= up(STATION_LOD1_MAX_PX)) return 0
      return 1
    case 0:
      return extentPx < down(STATION_LOD1_MAX_PX) ? nominalLod(extentPx) : 0
  }
}

export function modelFile(family: StationModelFamily, lod: LodIndex): string {
  return `${family}_lod${lod}.glb`
}

export function modelUrl(family: StationModelFamily, lod: LodIndex): string {
  return `${STATION_MODEL_BASE_URL}/${modelFile(family, lod)}`
}

/** Beacon node kinds use `room` for room servers. Sensor, unknown and
 * observer kinds have no sculpture of their own and stay native markers;
 * the observer renders only as an accessory on an associated primary. */
export function familyForKind(kind: string): StationModelFamily | null {
  switch (kind) {
    case 'repeater':
      return 'repeater'
    case 'room':
    case 'room_server':
      return 'room_server'
    case 'companion':
      return 'companion'
    default:
      return null
  }
}

/** Nominal anchor heights in GLB metres, pinned against the build manifest. */
export type StationModelAnchors = {
  mountBase: number
  antennaTip: number
  antennaCenter: number
  labelAnchor: number
}

export const STATION_MODEL_ANCHORS: Record<StationModelFamily, StationModelAnchors> = {
  repeater: {mountBase: 0, antennaTip: 2.0, antennaCenter: 1.2, labelAnchor: 2.3},
  room_server: {mountBase: 0, antennaTip: 2.0, antennaCenter: 1.55, labelAnchor: 2.3},
  companion: {mountBase: 0, antennaTip: 2.0, antennaCenter: 1.0, labelAnchor: 2.3},
  observer: {mountBase: 0, antennaTip: 1.0, antennaCenter: 0.6, labelAnchor: 1.2},
}

/** World-space tip height above the mount base: scaled crown for modelled
 * primaries, logical 30 m anchor for marker-only nodes. */
export function tipHeightM(family: StationModelFamily | null): number {
  if (!family) return 30
  return STATION_REFERENCE_HEIGHT_M[family] * stationScale(family)
}

/** World-space label lift: just above the scaled crown, lower for dots. */
export function labelHeightM(family: StationModelFamily | null): number {
  if (!family) return 12
  return STATION_MODEL_ANCHORS[family].labelAnchor * stationScale(family) + 3
}

/** Observer accessory only with a verified association on a modelled primary. */
export function hasObserverAccessory(node: {kind: string; observerIds?: string[]}): boolean {
  return familyForKind(node.kind) !== null && !!node.observerIds && node.observerIds.length > 0
}

/** Approved GLB Y-up attachment ports, identical across authored LODs. */
export const STATION_CABLE_PORT: Record<StationModelFamily, readonly [number, number, number]> = {
  repeater: [0.125, 0.375, -0.65],
  room_server: [0.125, 0.375, -0.75],
  companion: [0.125, 0.375, -0.65],
  observer: [0.125, 0.375, 0.75],
}
export const CABLE_START = [0, 0.375, 0.05] as const
export const CABLE_END = [0.7, 0.375, 0.05] as const

/** Northward offset in world metres. Cable local +X rotates to local -Z.
 * Both sculptures have the same fixed scale (90) and shared heading. */
export function accessoryOffsetM(family: StationModelFamily): number {
  return STATION_CABLE_PORT.observer[2] - STATION_CABLE_PORT[family][2] + CABLE_END[0]
}
