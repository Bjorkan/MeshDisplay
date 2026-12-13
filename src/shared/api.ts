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
export const SNAPSHOT_VERSION = 1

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
})
const receptionSchema = z.object({
  id: z.number(),
  observerId: z.string(),
  time: z.number(),
  kind: z.number(),
  route: z.string(),
  hops: z.number(),
  rssi: z.number().nullable(),
  snr: z.number().nullable(),
  senderId: z.string().nullable(),
  lastHop: z.string().nullable(),
})
const linkSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  time: z.number(),
  confidence: z.enum(['inferred', 'direct-advert', 'neighbor-report']),
})
export const snapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  site: siteSchema,
  broker: z.enum(['unconfigured', 'connecting', 'connected', 'offline']),
  nodes: z.array(nodeSchema),
  observers: z.array(observerSchema),
  recent: z.array(receptionSchema),
  links: z.array(linkSchema),
  receptionsPerMinute: z.number(),
  lastPacket: z.number().nullable(),
  generatedAt: z.number(),
})

export type SnapshotWire = z.infer<typeof snapshotSchema>

/** Validate an unknown HTTP payload as the current snapshot contract. */
export function parseSnapshot(payload: unknown): SnapshotWire {
  return snapshotSchema.parse(payload)
}
