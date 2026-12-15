import type {Node, Snapshot} from '../../shared/types'
import {wrapLongitudeDelta} from '../../shared/geo'

export const REPEATER_FOCUS_RANGE = 900

/** In local Mercator coordinates, the camera looks away from its offset. */
export const neighborBearing = (dx: number, dz: number) => Math.atan2(-dx, -dz)

function positioned(node: Node | undefined): node is Node & {lat: number; lon: number} {
  return (
    !!node &&
    node.lat != null &&
    node.lon != null &&
    Number.isFinite(node.lat) &&
    Number.isFinite(node.lon) &&
    Math.abs(node.lat) < 85 &&
    Math.abs(node.lon) <= 180
  )
}

/** Use only actual neighbor reports, measured reception links or direct
 * adverts. A nearby position alone is not evidence of radio connectivity. */
export function repeaterNeighbors(
  data: Snapshot,
  id: string,
  eligible: (node: Node) => boolean = () => true,
): Node[] {
  const nodes = new Map(data.nodes.map((node) => [node.id, node]))
  const subject = nodes.get(id)
  if (!positioned(subject) || subject.kind !== 'repeater') return []
  const candidates = new Map<string, {node: Node; time: number}>()
  for (const link of [...(data.qualityLinks ?? []), ...(data.links ?? [])]) {
    if (
      link.quality?.source !== 'neighbor' &&
      link.quality?.source !== 'receptions' &&
      link.confidence !== 'direct-advert'
    )
      continue
    const a = nodes.get(link.from)
    const b = nodes.get(link.to)
    const from = a?.assoc ?? a?.id
    const to = b?.assoc ?? b?.id
    const other = from === id ? to : to === id ? from : undefined
    if (!other || other === id) continue
    const node = nodes.get(other)
    if (!positioned(node) || !eligible(node)) continue
    const dx = wrapLongitudeDelta(node.lon - subject.lon) * Math.cos((subject.lat * Math.PI) / 180)
    const dz = node.lat - subject.lat
    if (Math.hypot(dx, dz) < 0.0001) continue
    const time = link.quality?.lastSeen ?? link.time
    if ((candidates.get(other)?.time ?? -Infinity) < time) candidates.set(other, {node, time})
  }
  return [...candidates.values()]
    .sort((a, b) => b.time - a.time || a.node.id.localeCompare(b.node.id))
    .slice(0, 2)
    .map(({node}) => node)
}
