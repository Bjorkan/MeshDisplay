import type {Snapshot, TrafficEvent} from '../../shared/types'
import {linkTrafficTime} from '../../shared/linkQuality'
import {newerPacketMetadata} from '../../shared/packetMetadata'
import {MAX_TRAFFIC_EVENTS, TRAFFIC_EVENT_WINDOW_MS} from '../../shared/api'

export const PACKET_DURATION_MS = 2200
const WAIT_FOR_ANCHOR_MS = 5000
const MIN_PACKET_SPACING_MS = 120
const MAX_CHAIN_WAIT_MS = 60000
const SEEN_TTL_MS = 60000

export type HopPhase = 'departure' | 'arrival'
export type HopReaction = (event: TrafficEvent, phase: HopPhase, at: number) => void

const MAX_REACTION_LATENESS_MS = 400

type Pending<T> = {
  event: TrafficEvent
  queuedAt: number
  observed: boolean
  eligibleAt?: number
  startedAt?: number
  path?: T
}

/** Independent packet identities and a monotonic presentation clock.
 * A snapshot is an overlapping delivery batch, never an animation clock. */
export class TrafficTimeline<T> {
  private readonly seen = new Map<string, number>()
  private readonly pending = new Map<string, Pending<T>>()
  private readonly lastStartByLink = new Map<string, number>()
  private readonly progress = new Map<string, number>()
  private previous: Snapshot | undefined
  private enabled = false

  get hasWork() {
    return this.pending.size > 0
  }

  linkProgress(key: string) {
    return this.progress.get(key)
  }

  ingest(data: Snapshot, now: number, enabled: boolean) {
    if (!enabled) {
      this.pending.clear()
      this.lastStartByLink.clear()
      this.progress.clear()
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
    // Metadata can arrive after a hop starts. Update the existing entries,
    // including queued successors, without touching their animation clocks.
    const metadata = new Map<string, TrafficEvent['metadata']>()
    for (const event of events) {
      if (event.packetRef && event.metadata)
        metadata.set(
          event.packetRef,
          newerPacketMetadata(metadata.get(event.packetRef), event.metadata),
        )
    }
    for (const entry of this.pending.values()) {
      if (!entry.event.packetRef) continue
      const next = newerPacketMetadata(entry.event.metadata, metadata.get(entry.event.packetRef))
      if (next !== entry.event.metadata) entry.event = {...entry.event, metadata: next}
    }
    for (const event of events) {
      const age =
        (data.trafficGeneratedAt ?? data.generatedAt) - (event.receivedAt ?? event.heardAt)
      if (age < 0 || age > TRAFFIC_EVENT_WINDOW_MS || this.seen.has(event.id)) continue
      this.seen.set(event.id, now)
      if (!enabled || this.pending.size >= MAX_TRAFFIC_EVENTS) continue
      this.pending.set(event.id, {
        event: event.packetRef
          ? {...event, metadata: newerPacketMetadata(event.metadata, metadata.get(event.packetRef))}
          : event,
        queuedAt: now,
        observed: data.trafficEvents !== undefined,
      })
    }
  }

  sample(
    now: number,
    resolve: (event: TrafficEvent) => T | undefined,
    refreshPaths = false,
    onReaction?: HopReaction,
  ) {
    const active: {event: TrafficEvent; path: T; t: number}[] = []
    this.progress.clear()
    // Complete old hops first so their successor can start in this very frame.
    for (const [id, entry] of this.pending) {
      if (
        (entry.startedAt !== undefined && now - entry.startedAt >= PACKET_DURATION_MS) ||
        now - entry.queuedAt > MAX_CHAIN_WAIT_MS
      ) {
        if (entry.observed && entry.startedAt !== undefined) {
          const arrival = entry.startedAt + PACKET_DURATION_MS
          if (now >= arrival && now - arrival <= MAX_REACTION_LATENESS_MS)
            onReaction?.(entry.event, 'arrival', arrival)
        }
        this.pending.delete(id)
      }
    }
    for (const [id, entry] of this.pending) {
      const link = entry.event.from + '>' + entry.event.to
      const record = (value: number) =>
        this.progress.set(link, Math.max(value, this.progress.get(link) ?? 0))
      if (entry.startedAt === undefined) {
        const previous = entry.event.previousId
        if (previous && previous !== id && this.pending.has(previous)) {
          record(0)
          continue
        }
        entry.eligibleAt ??= now
        if (now - entry.eligibleAt > WAIT_FOR_ANCHOR_MS) {
          this.pending.delete(id)
          continue
        }
        record(0)
        // Several packets in one delivery batch must not occupy the same pixel.
        const lastStart = this.lastStartByLink.get(link) ?? -Infinity
        if (now - lastStart < MIN_PACKET_SPACING_MS) continue
        const path = resolve(entry.event)
        if (path === undefined) continue
        entry.path = path
        entry.startedAt = now
        this.lastStartByLink.set(link, now)
        if (entry.observed) onReaction?.(entry.event, 'departure', now)
      }
      if (refreshPaths) entry.path = resolve(entry.event) ?? entry.path
      const t = (now - entry.startedAt) / PACKET_DURATION_MS
      if (t >= 1) {
        this.pending.delete(id)
        continue
      }
      record(t)
      if (entry.path !== undefined) active.push({event: entry.event, path: entry.path, t})
    }
    return active
  }
}
