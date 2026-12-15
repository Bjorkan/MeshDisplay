import type {RegionBoundary} from './regionBoundaries'
export type Site = {name: string; lat: number; lon: number; radiusKm: number}
export type StationDetails = {
  radio?: string
  minFirmwareVersion?: string
  supportsMultibytePaths?: boolean
  supportsMultibyteTraces?: boolean
  meshmapper?: {
    iata: string
    fetchedAt?: number
    carpeater?: boolean
    defaultScope?: string
    scopes?: string[]
  }
}
export type Node = {
  id: string
  name: string
  kind: string
  lat: number | null
  lon: number | null
  lastSeen: number
  /** Primary node id this observer-kind node is anchored to via the Beacon
   * observer association. Absent for explicitly positioned observers. */
  assoc?: string | null
  /** Associated observer keys for a primary node radio. */
  observerIds?: string[]
  details?: StationDetails
}
/**
 * Independently derived display state. A node not heard recently is stale,
 * never assumed offline; unknown means no timestamp was ever established
 * (for example a retained report without one).
 */
export type Presence = 'live' | 'recent' | 'stale' | 'offline' | 'unknown'
export type Observer = {
  id: string
  name: string
  region: string
  lastSeen: number
  status: string
  firmware: string | null
  batteryMv: number | null
  presence: Presence
}
export type Reception = {
  id: number
  observerId: string
  time: number
  kind: number
  route: string
  hops: number
  rssi: number | null
  snr: number | null
  senderId: string | null
  lastHop: string | null
  packetHash: string | null
}
export type LinkQuality = {
  snr: number | null
  rssi: number | null
  samples: number
  lastSeen: number
  source: 'receptions' | 'neighbor' | 'unknown'
  direction: 'directed' | 'combined' | 'unknown'
}
export type Link = {
  id: string
  from: string
  to: string
  time: number
  confidence: 'inferred' | 'direct-advert'
  quality?: LinkQuality
  persistent?: boolean
  trafficAt?: number | null
  payloadType?: number | null
}
/**
 * One logical radio packet correlated across observers. Receptions that
 * share an explicit packet hash within a 30 s bucket are one packet seen
 * several times; hash-less receptions stay uncorrelated singles. Never a
 * claim that every hop was observed.
 */
export type LogicalPacket = {
  id: string
  hash: string | null
  firstTime: number
  lastTime: number
  observers: string[]
  kinds: number[]
  receptions: number
}
/** Counters strictly inside the configured site radius. */
export type SiteStats = {
  nodes: number
  liveObservers: number
  receptionsPerMinute: number
}
/** End-to-end identity evidence, independent of the displayed radio leg.
 * null means conflicting attribution; undefined means no usable evidence. */
export type PacketIdentity = {id: string; name?: string; evidence: 'origin' | 'resolved'}
export type PacketMetadata = {
  updatedAt: number
  sender?: PacketIdentity | null
  recipient?: PacketIdentity | null
  publicMessage?: {channel: 'Public'; sender?: string; preview: string} | null
}

/** One identifiable, geographically attributable packet leg; not a link refresh. */
export type TrafficEvent = {
  id: string
  from: string
  to: string
  heardAt: number
  payloadType: number | null
  confidence: Link['confidence']
  /** Previous consecutive resolved hop of the same packet, if available. */
  previousId?: string
  packetRef?: string
  metadata?: PacketMetadata
  /** MeshDisplay receipt time for a genuine live WebSocket observation. */
  receivedAt?: number
}
/** Historical, scoped observations. Never inserted into the live timeline. */
export type PacketHighlight = {
  kind: 'distance' | 'observers'
  packetRef: string
  heardAt: number
  payloadType: number | null
  distanceKm: number
  observerCount: number
  observerIds: string[]
  route: {from: string; to: string}[]
  /** Distinct contiguous, resolved segments from each recorded reception. */
  observationRoutes?: {observerId: string; route: {from: string; to: string}[]}[]
  sampled: boolean
  source?: 'beacon' | 'sqlite'
}

/** Ranked upstream activity, not a local RF transmission counter. */
export type DirectorSubject = {nodeId: string; kind: 'node' | 'observer'; observations: number}

export type Snapshot = {
  version: number
  site: Site
  boundaries?: RegionBoundary[]
  boundaryFallbackIds?: string[]
  publicMessages?: {ref: string; firstHeard: number; sender?: string; preview: string}[]
  source: 'unconfigured' | 'connecting' | 'connected' | 'offline'
  nodes: Node[]
  observers: Observer[]
  recent: Reception[]
  links: Link[]
  trafficEvents?: TrafficEvent[]
  highlights?: PacketHighlight[]
  directorSubjects?: DirectorSubject[]
  /** Client-only live delivery clock, separate from snapshot generation. */
  trafficGeneratedAt?: number
  qualityLinks?: Link[]
  packets: LogicalPacket[]
  siteStats: SiteStats
  receptionsPerMinute: number
  lastPacket: number | null
  generatedAt: number
}
