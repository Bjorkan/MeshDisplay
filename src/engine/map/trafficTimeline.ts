import type {Snapshot, TrafficEvent} from '../../shared/types'
import {linkTrafficTime} from '../../shared/linkQuality'
import {MAX_TRAFFIC_EVENTS, TRAFFIC_EVENT_WINDOW_MS} from '../../shared/api'

export const PACKET_DURATION_MS = 3500
const WAIT_FOR_ANCHOR_MS = 5000
const MIN_PACKET_SPACING_MS = 180
const SEEN_TTL_MS = 60000

type Pending<T> = {
  event: TrafficEvent
  queuedAt: number
  startedAt?: number
  path?: T
}

/** Independent packet identities and a monotonic presentation clock.
 * A snapshot is an overlapping delivery batch, never an animation clock. */
export class TrafficTimeline<T> {
  private readonly seen = new Map<string, number>()
  private readonly pending = new Map<string, Pending<T>>()
  private readonly lastStartByLink = new Map<string, number>()
  private previous: Snapshot | undefined
  private enabled = false

  get hasWork() {
    return this.pending.size > 0
  }

  ingest(data: Snapshot, now: number, enabled: boolean) {
    if (!enabled) {
      this.pending.clear()
      this.lastStartByLink.clear()
    }
    if (this.previous === data && this.enabled === enabled) return
    this.previous = data
    this.enabled = enabled
    for (const [id, at] of this.seen) if (now - at > SEEN_TTL_MS) this.seen.delete(id)
    for (const [key, at] of this.lastStartByLink)
      if (now - at > WAIT_FOR_ANCHOR_MS) this.lastStartByLink.delete(key)
    // Older servers and synthetic UI fixtures still have one timestamp per edge.
    const events =
      data.trafficEvents ??
      data.links.flatMap((link): TrafficEvent[] => {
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
    for (const event of events) {
      const age = data.generatedAt - event.heardAt
      if (age < 0 || age > TRAFFIC_EVENT_WINDOW_MS || this.seen.has(event.id)) continue
      this.seen.set(event.id, now)
      if (!enabled || this.pending.size >= MAX_TRAFFIC_EVENTS) continue
      this.pending.set(event.id, {event, queuedAt: now})
    }
  }

  sample(now: number, resolve: (event: TrafficEvent) => T | undefined) {
    const active: {event: TrafficEvent; path: T; t: number}[] = []
    for (const [id, entry] of this.pending) {
      if (entry.startedAt === undefined) {
        if (now - entry.queuedAt > WAIT_FOR_ANCHOR_MS) {
          this.pending.delete(id)
          continue
        }
        // Several packets in one delivery batch must not occupy the same pixel.
        const link = entry.event.from + '>' + entry.event.to
        const lastStart = this.lastStartByLink.get(link) ?? -Infinity
        if (now - lastStart < MIN_PACKET_SPACING_MS) continue
        const path = resolve(entry.event)
        if (path === undefined) continue
        entry.path = path
        entry.startedAt = now
        this.lastStartByLink.set(link, now)
      }
      const t = (now - entry.startedAt) / PACKET_DURATION_MS
      if (t >= 1) {
        this.pending.delete(id)
        continue
      }
      if (entry.path !== undefined) active.push({event: entry.event, path: entry.path, t})
    }
    return active
  }
}
