import type {Node} from '../../shared/types'
import {stationGeometrySignature} from './performance'
import {
  accessoryOffsetM,
  familyForKind,
  hasObserverAccessory,
  stationScale,
} from './stationModelCatalogue'

const METRES_PER_DEGREE = 40075016.686 / 360
export const MAX_STATION_DISPLACEMENT_M = 360
// A 3×3 cell search is sufficient only when a cell is at least as wide
// as the largest sum of two reservation radii.
const CELL = Math.ceil(2 * (1.06 * stationScale('repeater') + 3))
type Point = {x: number; z: number; radius: number}
export type StationLayout = {
  coord: [number, number]
  yaw: number
  offsetM: number
  markerOnly: boolean
  accessory?: [number, number]
}

export function stationYaw(id: string): number {
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  return (((hash >>> 24) % 8) * Math.PI) / 4
}

/** Stable, camera-independent layout. Reserve both footprints of a station
 * with an MQTT terminal, so its rotation and cable remain a single assembly.
 * Disks enclose the largest authored footprint in each family, including
 * all LODs. A bounded spatial hash avoids testing every pair every frame. */
let cached: {signature: string; layout: Map<string, StationLayout>} | undefined
export const CLOSE_STATION_SCALE = 0.5

export function stationLayout(
  nodes: Node[],
  closeIds?: ReadonlySet<string>,
): Map<string, StationLayout> {
  const regional = closeIds?.size ? stationLayout(nodes) : undefined
  const signature = stationGeometrySignature(nodes)
  if (!regional && cached?.signature === signature) return cached.layout
  const valid = nodes
    .slice(0, 500)
    .filter(
      (n) =>
        n.lon != null &&
        n.lat != null &&
        Number.isFinite(n.lon) &&
        Number.isFinite(n.lat) &&
        Math.abs(n.lat) < 85 &&
        Math.abs(n.lon) <= 180,
    )
    .sort(
      (a, b) =>
        Number(!!closeIds?.has(a.id)) - Number(!!closeIds?.has(b.id)) ||
        a.id.localeCompare(b.id),
    )
  const origin = valid[0]
  const layout = new Map<string, StationLayout>()
  if (!origin) return layout
  const lon0 = origin.lon!
  const lat0 = origin.lat!
  const eastScale = METRES_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180)
  const wrap = (lon: number) => ((lon + 540) % 360) - 180
  const coord = (x: number, z: number): [number, number] => [
    wrap(lon0 + x / eastScale),
    lat0 - z / METRES_PER_DEGREE,
  ]
  const cells = new Map<string, Point[]>()
  const key = (x: number, z: number) => Math.floor(x / CELL) + ':' + Math.floor(z / CELL)
  const free = (p: Point) => {
    const cx = Math.floor(p.x / CELL)
    const cz = Math.floor(p.z / CELL)
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        for (const q of cells.get(cx + dx + ':' + (cz + dz)) ?? []) {
          if ((p.x - q.x) ** 2 + (p.z - q.z) ** 2 < (p.radius + q.radius) ** 2) return false
        }
      }
    return true
  }
  const reserve = (p: Point) => {
    const k = key(p.x, p.z)
    const list = cells.get(k) ?? []
    list.push(p)
    cells.set(k, list)
  }
  for (const node of valid) {
    const family = familyForKind(node.kind)
    const original: [number, number] = [node.lon!, node.lat!]
    const yaw = stationYaw(node.id)
    if (!family) {
      layout.set(node.id, {coord: original, yaw, offsetM: 0, markerOnly: true})
      continue
    }
    const x = wrap(original[0] - lon0) * eastScale
    const z = (lat0 - original[1]) * METRES_PER_DEGREE
    const factor = closeIds?.has(node.id) ? CLOSE_STATION_SCALE : 1
    const scale = stationScale(family) * factor
    const radius = (family === 'companion' ? 0.83 : 1.06) * scale + 3
    const paired = hasObserverAccessory(node)
    const separation = accessoryOffsetM(family) * scale
    const accessoryX = -Math.sin(yaw) * separation
    const accessoryZ = -Math.cos(yaw) * separation
    const fixed = regional && !closeIds?.has(node.id) ? regional.get(node.id) : undefined
    if (fixed) {
      // Preserve distant regional positions and reserve their full footprints.
      layout.set(node.id, fixed)
      if (!fixed.markerOnly) {
        const px = wrap(fixed.coord[0] - lon0) * eastScale
        const pz = (lat0 - fixed.coord[1]) * METRES_PER_DEGREE
        reserve({x: px, z: pz, radius})
        if (paired)
          reserve({x: px + accessoryX, z: pz + accessoryZ, radius: 0.91 * scale + 3})
      }
      continue
    }
    function* candidates(): Generator<[number, number, number]> {
      yield [x, z, 0]
      // Allocate no candidate list for isolated stations. Search rings only
      // when the current footprint intersects an existing reservation.
      const step = 15 * factor
      for (
        let distance = step;
        distance <= MAX_STATION_DISPLACEMENT_M * factor;
        distance += step
      ) {
        const steps = Math.ceil((2 * Math.PI * distance) / step)
        for (let i = 0; i < steps; i++) {
          const angle = yaw + (i * Math.PI * 2) / steps
          yield [x + Math.cos(angle) * distance, z + Math.sin(angle) * distance, distance]
        }
      }
    }
    let placed = false
    for (const [px, pz, offsetM] of candidates()) {
      const main = {x: px, z: pz, radius}
      const terminal = {x: px + accessoryX, z: pz + accessoryZ, radius: 0.91 * scale + 3}
      if (!free(main) || (paired && !free(terminal))) continue
      reserve(main)
      if (paired) reserve(terminal)
      layout.set(node.id, {
        coord: offsetM ? coord(px, pz) : original,
        yaw,
        offsetM,
        markerOnly: false,
        ...(paired ? {accessory: coord(terminal.x, terminal.z)} : {}),
      })
      placed = true
      break
    }
    if (!placed) layout.set(node.id, {coord: original, yaw, offsetM: 0, markerOnly: true})
  }
  // An associated observer remains at its primary's logical radio location;
  // the accessory is a visual terminal, not a second geographical station.
  for (const node of valid) {
    const primary = node.kind === 'observer' && node.assoc ? layout.get(node.assoc) : undefined
    if (primary) layout.set(node.id, {...primary, markerOnly: true, accessory: undefined})
  }
  if (!regional) cached = {signature, layout}
  return layout
}
