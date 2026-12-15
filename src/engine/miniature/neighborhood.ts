import {KM_PER_DEGREE, wrapLongitudeDelta} from '../../shared/geo'
import type {Node, Snapshot} from '../../shared/types'
import {LINK_WINDOW_MS} from '../../shared/api'
import {recentTraffic} from './trafficPriority'

export type Neighborhood = {
  lon: number
  lat: number
  radiusM: number
  nodeIds: string[]
  activePairs?: number
}

/** A real, compact group of distinct station positions. Associated observers
 * are part of their primary model, not an extra geographical station. */
export function chooseNeighborhood(
  nodes: readonly Node[],
  seedId: string | undefined,
  radius = 1600,
  maxNodes = 8,
): Neighborhood | undefined {
  const valid = nodes.filter(
    (node): node is Node & {lat: number; lon: number} =>
      !node.assoc &&
      node.lat !== null &&
      node.lon !== null &&
      Number.isFinite(node.lat) &&
      Number.isFinite(node.lon) &&
      Math.abs(node.lat) < 85 &&
      Math.abs(node.lon) <= 180,
  )
  const seed = valid.find((node) => node.id === seedId)
  if (!seed) return
  const metres = KM_PER_DEGREE * 1000
  const longitudeMetres = metres * Math.cos((seed.lat * Math.PI) / 180)
  const nearby = valid
    .map((node) => ({
      id: node.id,
      x: wrapLongitudeDelta(node.lon - seed.lon) * longitudeMetres,
      z: (node.lat - seed.lat) * metres,
    }))
    .filter((point) => Math.hypot(point.x, point.z) <= radius)
    .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || a.id.localeCompare(b.id))
  const distinct: typeof nearby = []
  for (const point of nearby) {
    if (distinct.length >= maxNodes) break
    if (distinct.every((other) => Math.hypot(point.x - other.x, point.z - other.z) >= 75))
      distinct.push(point)
  }
  if (distinct.length < 3) return
  const x = distinct.reduce((sum, point) => sum + point.x, 0) / distinct.length
  const z = distinct.reduce((sum, point) => sum + point.z, 0) / distinct.length
  const radiusM = Math.max(...distinct.map((point) => Math.hypot(point.x - x, point.z - z)))
  return {
    lon: wrapLongitudeDelta(seed.lon + x / longitudeMetres),
    lat: seed.lat + z / metres,
    radiusM,
    nodeIds: distinct.map((point) => point.id),
  }
}

/** Fit the group conservatively in the smaller viewport dimension, reserving
 * room for station models. This is a framing estimate, not a DEM query. */
export function neighborhoodRange(radiusM: number, fov: number, aspect: number) {
  const halfAngle = Math.atan(Math.tan((fov * Math.PI) / 360) * Math.min(1, aspect))
  return Math.max(1400, ((radiusM + 240) * 1.25) / Math.max(0.01, Math.sin(halfAngle)))
}

type RadioPair = {a: string; b: string; time: number}

/** Use only actual, recent observed traffic, never a persistent quality
 * link's measurement timestamp. Associated radios share their primary site. */
function recentPairs(data: Snapshot, now: number): RadioPair[] {
  const nodes = new Map(data.nodes.map((node) => [node.id, node]))
  const pairs = new Map<string, RadioPair>()
  for (const link of [...(data.links ?? []), ...(data.trafficEvents ?? [])]) {
    const time =
      'heardAt' in link ? link.heardAt : (link.trafficAt ?? (link.persistent ? null : link.time))
    if (time == null || time > now || now - time > LINK_WINDOW_MS) continue
    const from = nodes.get(link.from)
    const to = nodes.get(link.to)
    if (!from || !to) continue
    const a = from.assoc ?? from.id
    const b = to.assoc ?? to.id
    if (a === b || !nodes.has(a) || !nodes.has(b)) continue
    const [first, second] = [a, b].sort()
    const key = first + '>' + second
    if ((pairs.get(key)?.time ?? -Infinity) < time) pairs.set(key, {a: first, b: second, time})
  }
  return [...pairs.values()]
}

/** Connected recent radio traffic within a city-sized geographic window. */
export function activeNeighborhoods(data: Snapshot, now: number): Neighborhood[] {
  const pairs = recentPairs(data, now)
  const adjacency = new Map<string, Set<string>>()
  for (const {a, b} of pairs) {
    if (!adjacency.has(a)) adjacency.set(a, new Set())
    if (!adjacency.has(b)) adjacency.set(b, new Set())
    adjacency.get(a)!.add(b)
    adjacency.get(b)!.add(a)
  }
  const positioned = data.nodes.filter(
    (node): node is Node & {lat: number; lon: number} =>
      !node.assoc &&
      node.lat != null &&
      node.lon != null &&
      Number.isFinite(node.lat) &&
      Number.isFinite(node.lon) &&
      Math.abs(node.lat) < 85 &&
      Math.abs(node.lon) <= 180 &&
      adjacency.has(node.id),
  )
  const candidates = new Map<string, Neighborhood>()
  for (const seed of positioned) {
    const longitudeScale = Math.cos((seed.lat * Math.PI) / 180)
    const local = positioned.filter((node) => {
      const x = wrapLongitudeDelta(node.lon - seed.lon) * longitudeScale
      return Math.hypot(x, node.lat - seed.lat) * KM_PER_DEGREE <= 12
    })
    const ids = new Set(local.map((node) => node.id))
    const connected = new Set([seed.id])
    const queue = [seed.id]
    for (let i = 0; i < queue.length; i++) {
      for (const next of adjacency.get(queue[i]) ?? []) {
        if (!ids.has(next) || connected.has(next)) continue
        connected.add(next)
        queue.push(next)
      }
    }
    const group = chooseNeighborhood(
      local.filter((node) => connected.has(node.id)),
      seed.id,
      12000,
      local.length,
    )
    if (!group) continue
    const nodeIds = [...connected].sort()
    const activePairs = pairs.filter(({a, b}) => connected.has(a) && connected.has(b)).length
    if (activePairs < 2) continue
    const key = nodeIds.join(',')
    const previous = candidates.get(key)
    if (!previous || group.radiusM < previous.radiusM)
      candidates.set(key, {...group, nodeIds, activePairs})
  }
  return [...candidates.values()].sort(
    (a, b) =>
      (b.activePairs ?? 0) - (a.activePairs ?? 0) ||
      b.nodeIds.length - a.nodeIds.length ||
      a.radiusM - b.radiusM ||
      a.nodeIds.join(',').localeCompare(b.nodeIds.join(',')),
  )
}

/** Pick a different area when possible; quiet clusters remain valid flyovers,
 * but only connected recent traffic qualifies for the long city hold. */
export function chooseTourNeighborhood(
  data: Snapshot,
  seedId: string | undefined,
  previous: readonly string[],
  now: number,
) {
  const active = activeNeighborhoods(data, now)
  const novel = (group: Neighborhood) =>
    group.nodeIds.filter((id) => previous.includes(id)).length < group.nodeIds.length / 2
  const preferred = active.find(novel) ?? active[0]
  if (preferred) return preferred
  const recent = data.nodes.filter(
    (node) =>
      Number.isFinite(node.lastSeen) &&
      node.lastSeen > 0 &&
      node.lastSeen <= now &&
      now - node.lastSeen < 86400000,
  )
  const quiet = recent.flatMap((node) => {
    const cluster = chooseNeighborhood(recent, node.id, 5000)
    return cluster ? [cluster] : []
  })
  return quiet.find(novel) ?? chooseNeighborhood(recent, seedId) ?? quiet[0]
}

/** Timestamp of the latest observed internal radio leg, not a node heartbeat. */
export function neighborhoodActivity(data: Snapshot, nodeIds: readonly string[], now: number) {
  const ids = new Set(nodeIds)
  let latest = -Infinity
  for (const {a, b, time} of recentPairs(data, now))
    if (ids.has(a) && ids.has(b)) latest = Math.max(latest, time)
  return latest
}

/** Approach from south, glide north into the centre, then hold the city view. */
export function flyoverPlan(radiusM: number, fov: number, aspect: number) {
  const range = neighborhoodRange(radiusM, fov, aspect)
  return {
    range,
    offsetM: Math.max(180, Math.min(3500, radiusM * 0.65)),
    durationMs: Math.max(16000, Math.min(32000, 16000 + radiusM * 2)),
  }
}

/** A busy city view must explain a substantial share of actual live traffic.
 * If activity is spread across the region, prefer the regional overview. */
export function chooseTrafficNeighborhood(
  data: Snapshot,
  now: number,
  previous: readonly string[],
): Neighborhood | undefined {
  const events = recentTraffic(data, now)
  if (!events.length) return undefined
  const owners = new Map(data.nodes.map((node) => [node.id, node.assoc ?? node.id]))
  const ranked = activeNeighborhoods(data, now)
    .map((group) => {
      const ids = new Set(group.nodeIds)
      const legs = events.filter(
        (event) => ids.has(owners.get(event.from)!) && ids.has(owners.get(event.to)!),
      ).length
      const overlap = group.nodeIds.filter((id) => previous.includes(id)).length
      return {group, legs, overlap}
    })
    .filter(
      ({group, legs, overlap}) =>
        legs >= 2 && legs >= events.length / 2 && overlap < group.nodeIds.length / 2,
    )
    .sort((a, b) => b.legs - a.legs || (b.group.activePairs ?? 0) - (a.group.activePairs ?? 0))
  return ranked[0]?.group
}
