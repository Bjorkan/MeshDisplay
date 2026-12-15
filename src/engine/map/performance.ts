import type {Node} from '../../shared/types'

/** Frame requests are demand-driven; a slow opacity fade needs no 60 Hz loop. */
export function trafficFrameDelay(
  times: readonly number[],
  now: number,
  dirty: boolean,
  reducedMotion: boolean,
  lifetime: number,
  pulseWindow: number,
): number | false {
  if (!reducedMotion && times.some((time) => now >= time && now - time < pulseWindow)) {
    return 33
  }
  if (dirty) return 100
  return times.some((time) => now - time < lifetime) ? 250 : false
}

/** lastSeen and incoming snapshot order do not affect a station's geometry. */
export function stationGeometrySignature(nodes: Node[]): string {
  return JSON.stringify(
    nodes
      .slice(0, 500)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => [
        node.id,
        node.name,
        node.kind,
        node.lon,
        node.lat,
        node.assoc,
        node.observerIds?.slice().sort(),
      ]),
  )
}
