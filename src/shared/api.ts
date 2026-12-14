import {z} from 'zod'

/**
 * Versioned snapshot API contract shared by the server and the browser.
 *
 * The server stamps every /api/snapshot payload with SNAPSHOT_VERSION and
 * the client validates it with parseSnapshot() before rendering. Bumping the
 * version requires a matching client that understands the new shape; unknown
 * future versions are rejected loudly instead of misrendered. This is the
 * seam where M1 adds typed deltas, sequence numbers and resume/recovery.
 */
export const SNAPSHOT_VERSION = 2

const siteSchema = z.object({
  name: z.string(),
  lat: z.number(),
  lon: z.number(),
  radiusKm: z.number(),
})
const nodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  lastSeen: z.number(),
})
const observerSchema = z.object({
  id: z.string(),
  name: z.string(),
  region: z.string(),
  lastSeen: z.number(),
  status: z.string(),
  firmware: z.string().nullable(),
  batteryMv: z.number().nullable(),
  presence: z.enum(['live', 'recent', 'stale', 'offline', 'unknown']),
})
const receptionSchema = z.object({
  live: z.boolean().optional(),
  id: z.number(),
  observerId: z.string(),
  time: z.number(),
  kind: z.number(),
  route: z.string(),
  hops: z.number(),
  hopsKnown: z.boolean().optional(),
  rssi: z.number().nullable(),
  snr: z.number().nullable(),
  senderId: z.string().nullable(),
  lastHop: z.string().nullable(),
  packetHash: z.string().nullable(),
})
const linkSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  time: z.number(),
  confidence: z.enum(['inferred', 'direct-advert', 'neighbor-report']),
})
const logicalPacketSchema = z.object({
  id: z.string(),
  hash: z.string().nullable(),
  firstTime: z.number(),
  lastTime: z.number(),
  observers: z.array(z.string()),
  kinds: z.array(z.number()),
  receptions: z.number(),
})
const siteStatsSchema = z.object({
  nodes: z.number(),
  liveObservers: z.number(),
  receptionsPerMinute: z.number(),
})
export const snapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  site: siteSchema,
  source: z.enum(['unconfigured', 'connecting', 'connected', 'offline']),
  nodes: z.array(nodeSchema),
  observers: z.array(observerSchema),
  recent: z.array(receptionSchema),
  links: z.array(linkSchema),
  packets: z.array(logicalPacketSchema),
  siteStats: siteStatsSchema,
  receptionsPerMinute: z.number(),
  lastPacket: z.number().nullable(),
  generatedAt: z.number(),
})

export type SnapshotWire = z.infer<typeof snapshotSchema>

/** Validate an unknown HTTP payload as the current snapshot contract. */
export function parseSnapshot(payload: unknown): SnapshotWire {
  return snapshotSchema.parse(payload)
}

const terrainInfoSchema = z.object({
  enabled: z.boolean(),
  attribution: z.string().nullable(),
  maxZoom: z.number().int().min(0).max(22),
  vectorEnabled: z.boolean().optional(),
  vectorAttribution: z.string().nullable().optional(),
})
const terrainGridSchema = z.object({
  rows: z.number().int().min(0).max(64),
  cols: z.number().int().min(0).max(64),
  heights: z.array(z.number().nullable()),
  zoom: z.number(),
  complete: z.boolean(),
})
const terrainHeightSchema = z.object({
  height: z.number().nullable(),
  zoom: z.number().nullable(),
})

export type TerrainInfo = z.infer<typeof terrainInfoSchema>
export type TerrainGrid = z.infer<typeof terrainGridSchema>

export function parseTerrainInfo(payload: unknown): TerrainInfo {
  return terrainInfoSchema.parse(payload)
}

export function parseTerrainGrid(payload: unknown): TerrainGrid {
  const grid = terrainGridSchema.parse(payload)
  if (grid.rows * grid.cols !== grid.heights.length) throw new Error('Terrain grid shape mismatch')
  if (grid.complete && (grid.rows < 2 || grid.cols < 2 || grid.heights.includes(null))) {
    throw new Error('Complete terrain grid has missing samples')
  }
  return grid
}

export function parseTerrainHeight(payload: unknown): {height: number | null; zoom: number | null} {
  return terrainHeightSchema.parse(payload)
}
