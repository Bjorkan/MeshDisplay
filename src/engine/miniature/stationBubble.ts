import type {Node, Snapshot} from '../../shared/types'
import {TRAFFIC_EVENT_WINDOW_MS} from '../../shared/api'

const kinds: Record<string, string> = {
  repeater: 'Repeater',
  room: 'Room server',
  room_server: 'Room server',
  observer: 'Observer',
  companion: 'Companion',
}

/** Counts only geographically resolved legs in the current bounded delivery
 * window. These are observations, not the station's total RF counters. */
export function stationBubbleContent(node: Node, data: Snapshot, now: number) {
  let incoming = 0
  let outgoing = 0
  const seen = new Set<string>()
  for (const event of data.trafficEvents ?? []) {
    const age = now - event.heardAt
    if (age < 0 || age > TRAFFIC_EVENT_WINDOW_MS || seen.has(event.id)) continue
    seen.add(event.id)
    if (event.to === node.id) incoming++
    if (event.from === node.id) outgoing++
  }
  return {
    name: node.name,
    kind: kinds[node.kind] ?? 'MeshCore node',
    activity:
      incoming || outgoing
        ? 'Observed 15s: ↓ ' + incoming + '  ↑ ' + outgoing
        : 'No resolved hops in 15s',
  }
}
