export type Site = {name: string; lat: number; lon: number; radiusKm: number}
export type Node = {
  id: string
  name: string
  kind: string
  lat: number | null
  lon: number | null
  lastSeen: number
}
export type Observer = {
  id: string
  name: string
  region: string
  lastSeen: number
  status: string
  firmware: string | null
  batteryMv: number | null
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
}
export type Link = {
  id: string
  from: string
  to: string
  time: number
  confidence: 'inferred' | 'direct-advert' | 'neighbor-report'
}
export type Snapshot = {
  version: number
  site: Site
  broker: 'unconfigured' | 'connecting' | 'connected' | 'offline'
  nodes: Node[]
  observers: Observer[]
  recent: Reception[]
  links: Link[]
  receptionsPerMinute: number
  lastPacket: number | null
  generatedAt: number
}
