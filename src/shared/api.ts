import {regionBoundarySchema} from './regionBoundaries'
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

/**
 * Link lifetime in milliseconds. Arches are drawn from packet observations
 * whose per-hop path hash is 2 or 3 bytes and fade out over this window;
 * 1-byte hashes are ambiguous by construction and never draw.
 */
export const LINK_WINDOW_MS = 5 * 60 * 1000
export const TRAFFIC_EVENT_WINDOW_MS = 15000
export const MAX_TRAFFIC_EVENTS = 128

const siteSchema = z.object({
  name: z.string(),
  lat: z.number(),
  lon: z.number(),
  radiusKm: z.number(),
})
export const stationDetailsSchema = z.object({
  radio: z.string().max(80).optional(),
  minFirmwareVersion: z.string().max(80).optional(),
  supportsMultibytePaths: z.boolean().optional(),
  supportsMultibyteTraces: z.boolean().optional(),
  meshmapper: z
    .object({
      iata: z.string().regex(/^[A-Z0-9]{3}$/),
      fetchedAt: z.number().optional(),
      carpeater: z.boolean().optional(),
      defaultScope: z.string().max(80).optional(),
      scopes: z.array(z.string().max(80)).max(12).optional(),
    })
    .optional(),
})
const nodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  lastSeen: z.number(),
  /** Primary node id this observer-kind node is anchored to via the Beacon
   * observer association. Absent for explicitly positioned observers. */
  assoc: z.string().nullable().optional(),
  /** Associated observer keys for a primary node radio. */
  observerIds: z.array(z.string()).optional(),
  details: stationDetailsSchema.optional(),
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
  packetHash: z.string().nullable(),
})
const linkQualitySchema = z.object({
  snr: z.number().nullable(),
  rssi: z.number().nullable(),
  samples: z.number().int().nonnegative(),
  lastSeen: z.number(),
  source: z.enum(['receptions', 'neighbor', 'unknown']),
  direction: z.enum(['directed', 'combined', 'unknown']),
})
const linkSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  time: z.number(),
  confidence: z.enum(['inferred', 'direct-advert']),
  quality: linkQualitySchema.optional(),
  persistent: z.boolean().optional(),
  trafficAt: z.number().nullable().optional(),
  payloadType: z.number().int().nullable().optional(),
})
const packetIdentitySchema = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/i),
  name: z.string().max(80).optional(),
  evidence: z.enum(['origin', 'resolved']),
})
const packetMetadataSchema = z.object({
  updatedAt: z.number(),
  sender: packetIdentitySchema.nullable().optional(),
  recipient: packetIdentitySchema.nullable().optional(),
  publicMessage: z
    .object({
      channel: z.literal('Public'),
      sender: z.string().max(80).optional(),
      preview: z.string().max(120),
    })
    .nullable()
    .optional(),
})
const trafficEventSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  heardAt: z.number(),
  payloadType: z.number().int().nullable(),
  confidence: z.enum(['inferred', 'direct-advert']),
  previousId: z.string().optional(),
  packetRef: z
    .string()
    .regex(/^[0-9a-f]{16}@\d+$/i)
    .optional(),
  metadata: packetMetadataSchema.optional(),
  receivedAt: z.number().optional(),
})
export const trafficMessageSchema = z.object({
  type: z.literal('traffic-events'),
  generatedAt: z.number(),
  events: z.array(trafficEventSchema).max(MAX_TRAFFIC_EVENTS),
})
export type TrafficMessage = z.infer<typeof trafficMessageSchema>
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
export const packetHighlightSchema = z.object({
  kind: z.enum(['distance', 'observers']),
  packetRef: z.string().regex(/^[0-9a-f]{16}@\d+$/i),
  heardAt: z.number(),
  payloadType: z.number().int().nullable(),
  distanceKm: z.number().nonnegative(),
  observerCount: z.number().int().positive(),
  observerIds: z.array(z.string()).max(500),
  route: z
    .array(z.object({from: z.string(), to: z.string()}))
    .min(1)
    .max(24),
  observationRoutes: z
    .array(
      z.object({
        observerId: z.string(),
        route: z.array(z.object({from: z.string(), to: z.string()})).min(1),
      }),
    )
    .optional(),
  sampled: z.boolean(),
  source: z.enum(['beacon', 'sqlite']).optional(),
})
export const snapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  site: siteSchema,
  boundaries: z.array(regionBoundarySchema).max(256).optional(),
  boundaryFallbackIds: z.array(z.string()).max(500).optional(),
  publicMessages: z
    .array(
      z.object({
        ref: z.string(),
        firstHeard: z.number(),
        sender: z.string().max(80).optional(),
        preview: z.string().max(120),
      }),
    )
    .max(100)
    .optional(),
  source: z.enum(['unconfigured', 'connecting', 'connected', 'offline']),
  nodes: z.array(nodeSchema),
  observers: z.array(observerSchema),
  recent: z.array(receptionSchema),
  links: z.array(linkSchema),
  trafficEvents: z.array(trafficEventSchema).max(MAX_TRAFFIC_EVENTS).optional(),
  highlights: z.array(packetHighlightSchema).max(2).optional(),
  directorSubjects: z
    .array(
      z.object({
        nodeId: z.string(),
        kind: z.enum(['node', 'observer']),
        observations: z.number().int().nonnegative(),
      }),
    )
    .max(40)
    .optional(),
  qualityLinks: z.array(linkSchema).optional(),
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

/** Section-level deltas preserve the existing versioned HTTP snapshot contract. */
export const snapshotDeltaSchema = z.object({
  type: z.literal('snapshot-delta'),
  version: z.literal(SNAPSHOT_VERSION),
  baseGeneratedAt: z.number(),
  generatedAt: z.number(),
  changes: snapshotSchema.omit({version: true, generatedAt: true}).partial(),
})

export type SnapshotDelta = z.infer<typeof snapshotDeltaSchema>

export function applySnapshotDelta(
  current: import('./types').Snapshot | undefined,
  payload: unknown,
): import('./types').Snapshot | null {
  const result = snapshotDeltaSchema.safeParse(payload)
  if (!result.success || !current) return null
  const delta = result.data
  if (
    current.version !== delta.version ||
    current.generatedAt !== delta.baseGeneratedAt ||
    delta.generatedAt <= current.generatedAt
  ) {
    return null
  }
  return {...current, ...delta.changes, generatedAt: delta.generatedAt}
}
