import type {Snapshot, TrafficEvent} from '../../shared/types'
import {TRAFFIC_EVENT_WINDOW_MS} from '../../shared/api'
import {linkTrafficTime} from '../../shared/linkQuality'

export const BUSY_PACKETS = 6
export const BUSY_LEGS = 12
export const QUIET_TRAFFIC_MS = 30000

/** The same scoped, resolved live legs that can be drawn on the map.
 * A retained link or a repeated snapshot is not a new packet. */
export function recentTraffic(data: Snapshot, now: number): TrafficEvent[] {
  const ids = new Set(data.nodes.map((node) => node.id))
  const events =
    data.trafficEvents ??
    (data.links ?? []).flatMap((link): TrafficEvent[] => {
      const heardAt = linkTrafficTime(link)
      return heardAt == null
        ? []
        : [
            {
              id: link.from + '>' + link.to + '@' + heardAt,
              from: link.from,
              to: link.to,
              heardAt,
              payloadType: link.payloadType ?? null,
              confidence: link.confidence,
            },
          ]
    })
  const unique = new Map<string, TrafficEvent>()
  for (const event of events) {
    const age = now - (event.receivedAt ?? event.heardAt)
    if (
      age >= 0 &&
      age <= TRAFFIC_EVENT_WINDOW_MS &&
      event.from !== event.to &&
      ids.has(event.from) &&
      ids.has(event.to)
    )
      unique.set(event.id, event)
  }
  return [...unique.values()]
}

/** Hysteresis: busy immediately on a burst, leave only after sustained low
 * activity. A single packet with many hops counts once as a packet, but
 * its many separately visible legs can still make an overview worthwhile. */
export class TrafficPriority {
  busy = false
  packets = 0
  legs = 0
  private quietSince: number | undefined
  private previous: Snapshot | undefined
  private checkedAt = -Infinity

  update(data: Snapshot, now: number) {
    if (this.previous === data && now - this.checkedAt >= 0 && now - this.checkedAt < 500)
      return this.busy
    this.previous = data
    this.checkedAt = now
    const events = recentTraffic(data, now)
    this.legs = events.length
    this.packets = new Set(events.map((event) => event.packetRef ?? event.id)).size
    if (this.packets >= BUSY_PACKETS || this.legs >= BUSY_LEGS) {
      this.busy = true
      this.quietSince = undefined
    } else if (this.busy) {
      if (this.packets <= 2 && this.legs <= 5) {
        this.quietSince ??= now
        if (now - this.quietSince >= QUIET_TRAFFIC_MS) {
          this.busy = false
          this.quietSince = undefined
        }
      } else this.quietSince = undefined
    }
    return this.busy
  }
}
