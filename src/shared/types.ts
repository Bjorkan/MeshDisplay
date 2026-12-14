export type Site = {name: string; lat: number; lon: number; radiusKm: number}
export type Node = {
  id: string
  name: string
  kind: string
  lat: number | null
  lon: number | null
  lastSeen: number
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
  /** True when this observation was received on Beacon's live stream. */
  live?: boolean
  id: number
  observerId: string
  time: number
  kind: number
  route: string
  /** Snapshot v2 keeps a numeric hop count; false means the count was unavailable. */
  hopsKnown?: boolean
  hops: number
  rssi: number | null
  snr: number | null
  senderId: string | null
  lastHop: string | null
  packetHash: string | null
}
export type Link = {
  id: string
  from: string
  to: string
  time: number
  confidence: 'inferred' | 'direct-advert' | 'neighbor-report'
}
/**
 * One Beacon packet summary keyed by its explicit hash in the local retention
 * window. The observer list records who received the packet, in no route order.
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
export type Snapshot = {
  version: number
  site: Site
  source: 'unconfigured' | 'connecting' | 'connected' | 'offline'
  nodes: Node[]
  observers: Observer[]
  recent: Reception[]
  links: Link[]
  packets: LogicalPacket[]
  siteStats: SiteStats
  receptionsPerMinute: number
  lastPacket: number | null
  generatedAt: number
}
