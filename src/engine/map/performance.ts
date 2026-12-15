import type {Node} from '../../shared/types'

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
