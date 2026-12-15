import {SNAPSHOT_VERSION, type SnapshotDelta} from '../src/shared/api'
import type {Snapshot} from '../src/shared/types'

/** One database read and JSON serialization per refresh, shared by every client. */
export function createSnapshotCache(read: () => Snapshot, clock = Date.now) {
  let entry: {snapshot: Snapshot; body: string; expires: number} | undefined
  function get(force = false) {
    const now = clock()
    if (!entry || force || now >= entry.expires) {
      const snapshot = read()
      entry = {snapshot, body: JSON.stringify(snapshot), expires: now + 1000}
    }
    return entry
  }
  return {get}
}

/** Compare bounded sections once on the server, not once per connected client. */
export function snapshotDelta(previous: Snapshot, next: Snapshot): SnapshotDelta {
  const changed = <T>(a: T, b: T): boolean => JSON.stringify(a) !== JSON.stringify(b)
  const changes: SnapshotDelta['changes'] = {}
  if (changed(previous.site, next.site)) changes.site = next.site
  if (changed(previous.boundaries, next.boundaries)) changes.boundaries = next.boundaries ?? []
  if (changed(previous.boundaryFallbackIds, next.boundaryFallbackIds))
    changes.boundaryFallbackIds = next.boundaryFallbackIds ?? []
  if (changed(previous.publicMessages, next.publicMessages))
    changes.publicMessages = next.publicMessages ?? []
  if (previous.source !== next.source) changes.source = next.source
  if (changed(previous.nodes, next.nodes)) changes.nodes = next.nodes
  if (changed(previous.observers, next.observers)) changes.observers = next.observers
  if (changed(previous.recent, next.recent)) changes.recent = next.recent
  if (changed(previous.links, next.links)) changes.links = next.links
  if (changed(previous.trafficEvents, next.trafficEvents))
    changes.trafficEvents = next.trafficEvents ?? []
  if (changed(previous.highlights, next.highlights)) changes.highlights = next.highlights ?? []
  if (changed(previous.directorSubjects, next.directorSubjects))
    changes.directorSubjects = next.directorSubjects ?? []
  if (changed(previous.qualityLinks, next.qualityLinks))
    changes.qualityLinks = next.qualityLinks ?? []
  if (changed(previous.packets, next.packets)) changes.packets = next.packets
  if (changed(previous.siteStats, next.siteStats)) changes.siteStats = next.siteStats
  if (previous.receptionsPerMinute !== next.receptionsPerMinute)
    changes.receptionsPerMinute = next.receptionsPerMinute
  if (previous.lastPacket !== next.lastPacket) changes.lastPacket = next.lastPacket
  return {
    type: 'snapshot-delta',
    version: SNAPSHOT_VERSION,
    baseGeneratedAt: previous.generatedAt,
    generatedAt: next.generatedAt,
    changes,
  }
}
