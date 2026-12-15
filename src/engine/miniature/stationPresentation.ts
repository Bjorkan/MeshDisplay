import type {Node} from '../../shared/types'
import {stationGeometrySignature} from '../map/performance'
import {CLOSE_STATION_SCALE, stationLayout, type StationLayout} from '../map/stationLayout'
import {local, type Frame} from './geometry'

export const CLOSE_ENTER_RANGE_M = 1000
export const CLOSE_EXIT_RANGE_M = 1350
export const CLOSE_ENTER_RADIUS_M = 600
export const CLOSE_EXIT_RADIUS_M = 900
export const STATION_TRANSITION_MS = 480

export type PresentedStation = StationLayout & {factor: number}
type Layout = Map<string, PresentedStation>
type Transition = {from: Layout; to: Layout; at: number}

function ease(t: number) {
  t = Math.max(0, Math.min(1, t))
  return t * t * (3 - 2 * t)
}

function coordinate(a: [number, number], b: [number, number], t: number): [number, number] {
  const delta = ((b[0] - a[0] + 540) % 360) - 180
  return [a[0] + delta * t, a[1] + (b[1] - a[1]) * t]
}

/** Scale first when entering close mode, separate first when leaving it.
 * Only the two target layouts are collision solved, never the animation. */
export function blendStation(
  a: PresentedStation,
  b: PresentedStation,
  t: number,
): PresentedStation {
  if (t <= 0) return a
  if (t >= 1) return b
  if (
    a.factor === b.factor &&
    a.coord[0] === b.coord[0] &&
    a.coord[1] === b.coord[1] &&
    a.accessory?.[0] === b.accessory?.[0] &&
    a.accessory?.[1] === b.accessory?.[1] &&
    a.markerOnly === b.markerOnly &&
    a.yaw === b.yaw
  )
    return b
  const shrink = b.factor < a.factor
  const grow = b.factor > a.factor
  const scaleT = shrink ? ease(t / 0.4) : grow ? ease((t - 0.6) / 0.4) : ease(t)
  const moveT = shrink ? ease((t - 0.4) / 0.6) : grow ? ease(t / 0.6) : ease(t)
  const coord = coordinate(a.coord, b.coord, moveT)
  const factor = a.factor + (b.factor - a.factor) * scaleT
  let accessory = b.accessory ?? a.accessory
  if (a.accessory && b.accessory) {
    const relativeA = a.accessory[0] - a.coord[0]
    const relativeB = b.accessory[0] - b.coord[0]
    accessory = [
      coord[0] + relativeA + (relativeB - relativeA) * scaleT,
      coord[1] +
        a.accessory[1] -
        a.coord[1] +
        (b.accessory[1] - b.coord[1] - (a.accessory[1] - a.coord[1])) * scaleT,
    ]
  }
  return {
    ...b,
    coord,
    factor,
    accessory,
    offsetM: a.offsetM + (b.offsetM - a.offsetM) * moveT,
    markerOnly: a.markerOnly || b.markerOnly,
  }
}

export class StationPresentation {
  private nodes: Node[] | undefined
  private signature = ''
  private closeIds = new Set<string>()
  private current: Layout | undefined
  private transition: Transition | undefined
  close = false

  get active() {
    return !!this.transition
  }

  update(
    nodes: Node[],
    frame: Frame,
    focusX: number,
    focusZ: number,
    range: number,
    now: number,
    reducedMotion = false,
  ): Layout | undefined {
    const nextClose = range <= (this.close ? CLOSE_EXIT_RANGE_M : CLOSE_ENTER_RANGE_M)
    const nextIds = new Set<string>()
    if (nextClose) {
      for (const node of nodes.slice(0, 500)) {
        if (node.lon == null || node.lat == null) continue
        const [x, z] = local(frame, node.lon, node.lat)
        const radius = this.closeIds.has(node.id) ? CLOSE_EXIT_RADIUS_M : CLOSE_ENTER_RADIUS_M
        if (Math.hypot(x - focusX, z - focusZ) <= radius) nextIds.add(node.id)
      }
    }
    for (const node of nodes) {
      if (!node.assoc) continue
      if (nextIds.has(node.assoc)) nextIds.add(node.id)
      else nextIds.delete(node.id)
    }
    let changed = !this.current || nextIds.size !== this.closeIds.size
    changed ||= [...nextIds].some((id) => !this.closeIds.has(id))
    if (nodes !== this.nodes) {
      this.nodes = nodes
      const signature = stationGeometrySignature(nodes)
      changed ||= this.signature !== signature
      this.signature = signature
    }
    this.close = nextClose
    if (changed) {
      const previous = this.sample(now) ?? this.current
      this.closeIds = nextIds
      const target = new Map(
        [...stationLayout(nodes, nextIds)].map(([id, position]) => [
          id,
          {...position, factor: nextIds.has(id) ? CLOSE_STATION_SCALE : 1},
        ]),
      )
      if (!previous || reducedMotion) {
        this.current = target
        this.transition = undefined
        return target
      }
      this.transition = {from: previous, to: target, at: now}
    }
    return this.sample(now)
  }

  private sample(now: number): Layout | undefined {
    const transition = this.transition
    if (!transition) return undefined
    const t = (now - transition.at) / STATION_TRANSITION_MS
    if (t >= 1) {
      this.current = transition.to
      this.transition = undefined
      return this.current
    }
    this.current = new Map(
      [...transition.to].map(([id, target]) => [
        id,
        blendStation(transition.from.get(id) ?? target, target, t),
      ]),
    )
    return this.current
  }
}
