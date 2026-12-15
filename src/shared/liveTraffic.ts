import {boundaryLegFilter} from './regionBoundaries'
import {LINK_WINDOW_MS, MAX_TRAFFIC_EVENTS, TRAFFIC_EVENT_WINDOW_MS} from './api'
import type {Link, Snapshot, TrafficEvent} from './types'
import {newerPacketMetadata} from './packetMetadata'

export type TrafficBatch = {generatedAt: number; events: TrafficEvent[]}

export function mergeTrafficMessages(
  previous: TrafficBatch | undefined,
  next: TrafficBatch,
): TrafficBatch {
  const generatedAt = Math.max(previous?.generatedAt ?? 0, next.generatedAt)
  const events = new Map<string, TrafficEvent>()
  for (const event of [...(previous?.events ?? []), ...next.events]) {
    const old = events.get(event.id)
    const receivedAt = old?.receivedAt ?? event.receivedAt
    const age = generatedAt - (receivedAt ?? event.heardAt)
    if (age < 0 || age > TRAFFIC_EVENT_WINDOW_MS) continue
    events.set(event.id, {
      ...event,
      previousId: old?.previousId ?? event.previousId,
      packetRef: event.packetRef ?? old?.packetRef,
      metadata: newerPacketMetadata(old?.metadata, event.metadata),
      receivedAt,
    })
  }
  return {
    generatedAt,
    events: [...events.values()].sort((a, b) => a.heardAt - b.heardAt).slice(-MAX_TRAFFIC_EVENTS),
  }
}

/** Live packets reach the map independently of snapshot generations.
 * Provisional live edges use existing SNR evidence, never invented signal. */
export function trafficView(
  snapshot: Snapshot,
  live: TrafficBatch | undefined,
  mode: 'traffic' | 'quality',
): Snapshot {
  if (!live)
    return mode === 'quality'
      ? {...snapshot, links: snapshot.qualityLinks ?? snapshot.links}
      : snapshot
  const batch = mergeTrafficMessages(live, {
    generatedAt: snapshot.generatedAt,
    events: snapshot.trafficEvents ?? [],
  })
  const links = mode === 'quality' ? (snapshot.qualityLinks ?? snapshot.links) : snapshot.links
  const byPair = new Map(links.map((link) => [link.from + '>' + link.to, link]))
  const ids = new Set(snapshot.nodes.map((node) => node.id))
  const allowedLeg = boundaryLegFilter(
    snapshot.boundaries ?? [],
    snapshot.nodes,
    snapshot.boundaryFallbackIds,
  )
  const qualityByPair = new Map(
    (snapshot.qualityLinks ?? []).map((link) => [link.from + '>' + link.to, link.quality]),
  )
  if (mode === 'traffic') {
    for (const event of batch.events) {
      if (!allowedLeg(event.from, event.to)) continue
      const key = event.from + '>' + event.to
      const old = byPair.get(key)
      if (old && old.time >= event.heardAt) continue
      const link: Link = {
        id: key + '@' + event.heardAt,
        from: event.from,
        to: event.to,
        time: event.heardAt,
        confidence: event.confidence,
        payloadType: event.payloadType,
        quality: old?.quality ?? qualityByPair.get(key),
      }
      byPair.set(key, link)
    }
  }
  return {
    ...snapshot,
    trafficGeneratedAt: batch.generatedAt,
    trafficEvents: batch.events.filter((event) => allowedLeg(event.from, event.to)),
    links:
      mode === 'quality'
        ? links
        : [...byPair.values()]
            .filter(
              (link) =>
                ids.has(link.from) &&
                ids.has(link.to) &&
                allowedLeg(link.from, link.to) &&
                (link.persistent || batch.generatedAt - link.time < LINK_WINDOW_MS),
            )
            .sort((a, b) => b.time - a.time),
  }
}
