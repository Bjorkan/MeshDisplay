import type {Node, PacketHighlight, TrafficEvent} from '../src/shared/types'
import {packetReference} from '../src/shared/packetMetadata'
import {wrapLongitudeDelta} from '../src/shared/geo'

export const HIGHLIGHT_WINDOW_MS = 86400000
export const HIGHLIGHT_ROW_LIMIT = 20000
export type HistoricalObservation = {
  id: number
  packetHash: string | null
  time: number
  observerId: string
  kind: number
  resolvedConfidence: string | null
}

type Point = Node & {lat: number; lon: number}
function distance(a: Point, b: Point) {
  const rad = Math.PI / 180
  const p = ((b.lat - a.lat) * rad) / 2
  const l = (wrapLongitudeDelta(b.lon - a.lon) * rad) / 2
  const h = Math.sin(p) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(l) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))))
}

type Route = {route: PacketHighlight['route']; distanceKm: number}
type ObservationRoute = NonNullable<PacketHighlight['observationRoutes']>[number]

/** Never connect independent observations or bridge gaps in resolved evidence. */
function observedSegments(legs: TrafficEvent[], points: Map<string, Point>) {
  const segments: PacketHighlight['route'][] = []
  let previous: TrafficEvent | undefined
  let route: PacketHighlight['route'] = []
  for (const leg of legs) {
    if (!points.has(leg.from) || !points.has(leg.to) || leg.from === leg.to) {
      previous = undefined
      continue
    }
    if (!previous || leg.previousId !== previous.id || previous.to !== leg.from) {
      route = []
      segments.push(route)
    }
    route.push({from: leg.from, to: leg.to})
    previous = leg
  }
  return segments
}
function bestRoute(legs: TrafficEvent[], points: Map<string, Point>): Route | undefined {
  let best: Route | undefined
  let route: Route = {route: [], distanceKm: 0}
  let seen = new Set<string>()
  let previous: TrafficEvent | undefined
  for (const leg of legs.slice(0, 24)) {
    const a = points.get(leg.from),
      b = points.get(leg.to)
    if (!a || !b || leg.from === leg.to) {
      previous = undefined
      continue
    }
    if (
      !previous ||
      leg.previousId !== previous.id ||
      previous.to !== leg.from ||
      seen.has(leg.to)
    ) {
      route = {route: [], distanceKm: 0}
      seen = new Set([leg.from])
    }
    seen.add(leg.to)
    route.route.push({from: leg.from, to: leg.to})
    route.distanceKm += distance(a, b)
    if (!best || route.distanceKm > best.distanceKm)
      best = {route: [...route.route], distanceKm: route.distanceKm}
    previous = leg
  }
  return best
}

/** Use existing 30-second occurrence identity. Never join separate
 * observations into a fictional end-to-end route. Counts include each
 * mapped receiving observer once, even when its path is not resolvable. */
export function selectPacketHighlights<T extends HistoricalObservation>(
  rows: T[],
  nodes: Node[],
  resolveLegs: (row: T) => TrafficEvent[],
  now: number,
  sampled: boolean,
): PacketHighlight[] {
  const points = new Map(
    nodes
      .filter(
        (n): n is Point =>
          n.lat !== null &&
          n.lon !== null &&
          Number.isFinite(n.lat) &&
          Number.isFinite(n.lon) &&
          Math.abs(n.lat) <= 85 &&
          Math.abs(n.lon) <= 180,
      )
      .map((n) => [n.id, n]),
  )
  const groups = new Map<
    string,
    {
      heardAt: number
      kind: number
      observers: Set<string>
      best?: Route
      routes: Map<string, ObservationRoute>
      conflict: boolean
    }
  >()
  for (const row of rows) {
    if (row.time < now - HIGHLIGHT_WINDOW_MS || row.time > now - 15000) continue
    const ref = packetReference(row.packetHash, row.time)
    if (!ref) continue
    let group = groups.get(ref)
    if (!group) {
      group = {
        heardAt: row.time,
        kind: row.kind,
        observers: new Set(),
        routes: new Map(),
        conflict: false,
      }
      groups.set(ref, group)
    }
    group.heardAt = Math.min(group.heardAt, row.time)
    if (
      row.resolvedConfidence === 'ambiguous' ||
      row.resolvedConfidence === 'conflict' ||
      row.kind !== group.kind
    )
      group.conflict = true
    if (!points.has(row.observerId)) continue
    group.observers.add(row.observerId)
    if (group.conflict) continue
    const legs = resolveLegs(row)
    for (const route of observedSegments(legs, points)) {
      const key = JSON.stringify([row.observerId, route])
      group.routes.set(key, {observerId: row.observerId, route})
    }
    const route = bestRoute(legs, points)
    if (route && (!group.best || route.distanceKm > group.best.distanceKm)) group.best = route
  }
  const eligible = [...groups].flatMap(([packetRef, group]) => {
    if (group.conflict || !group.best || group.best.distanceKm <= 0 || !group.observers.size)
      return []
    return [
      {
        packetRef,
        heardAt: group.heardAt,
        payloadType: group.kind,
        distanceKm: group.best.distanceKm,
        observerCount: group.observers.size,
        observerIds: [...group.observers].sort(),
        observationRoutes: [...group.routes.values()],
        route: group.best.route,
        sampled,
      },
    ]
  })
  const stable = (a: Omit<PacketHighlight, 'kind'>, b: Omit<PacketHighlight, 'kind'>) =>
    b.heardAt - a.heardAt || a.packetRef.localeCompare(b.packetRef)
  const longest = eligible.sort((a, b) => b.distanceKm - a.distanceKm || stable(a, b))[0]
  const most = eligible.sort((a, b) => b.observerCount - a.observerCount || stable(a, b))[0]
  const result: PacketHighlight[] = []
  if (longest) {
    const {observationRoutes: _routes, ...distance} = longest
    void _routes
    result.push({...distance, kind: 'distance'})
  }
  if (most && most.observerCount > 1) result.push({...most, kind: 'observers'})
  return result
}
