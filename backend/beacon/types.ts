import {z} from 'zod'

/**
 * Beacon API wire types. Every external payload is validated here before it
 * touches storage or the UI. Schemas are strict on fields MeshDisplay relies
 * on and tolerant elsewhere: unknown provider fields are stripped, uncertain
 * ones are optional. All coordinates stay WGS84 decimal degrees.
 */

const iataEntry = z.object({
  iata: z.string(),
  lastHeard: z.number(),
})

export const beaconNodeSchema = z.object({
  id: z.string(),
  publicKey: z.string().regex(/^[0-9a-f]{64}$/i),
  name: z.string().default(''),
  nodeType: z.number(),
  nodeTypeName: z.string().default(''),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  lastSeen: z.number(),
  lastAdvertAt: z.number().nullable().optional(),
  firstSeen: z.number().optional(),
  iatas: z.array(iataEntry).default([]),
  isObserver: z.boolean().default(false),
  observerId: z.string().nullable().optional(),
  knownNeighborCount: z.number().default(0),
  neighborIds: z.array(z.string()).optional(),
  stale: z.boolean().default(false),
  locationSource: z.string().nullable().optional(),
  radio: z.string().nullable().optional(),
  minFirmwareVersion: z.string().nullable().optional(),
  supportsMultibytePaths: z.boolean().optional(),
  supportsMultibyteTraces: z.boolean().optional(),
  // MeshMapper metadata is an optional enrichment, never required for ingestion.
  meshmapper: z
    .object({
      iata: z.string().optional(),
      fetchedAt: z.number().optional(),
      carpeater: z.boolean().optional(),
      defaultScope: z
        .object({name: z.string().optional(), state: z.string().optional()})
        .optional(),
      scopes: z.array(z.object({scope: z.string()})).optional(),
    })
    .nullish()
    .catch(undefined),
})
export type BeaconNode = z.infer<typeof beaconNodeSchema>

export const nodePageSchema = z.object({
  items: z.array(beaconNodeSchema),
  nextCursor: z.number().nullable().optional(),
  hasMore: z.boolean().default(false),
  nextPageCursor: z.string().nullable().optional(),
})
export type BeaconNodePage = z.infer<typeof nodePageSchema>

const packetLatestObserverSchema = z.object({
  id: z.string(),
  displayName: z.string().nullable().optional(),
  iata: z.string().nullable().optional(),
  pathLength: z
    .object({
      raw: z.string().default(''),
      hashSize: z.number().default(1),
      hopCount: z.number().default(0),
    })
    .nullable()
    .optional(),
  pathBytes: z.string().nullable().optional(),
})

export const beaconPacketSummarySchema = z.object({
  packetHash: z.string().regex(/^[0-9a-f]{16}$/i),
  payloadType: z.number(),
  payloadTypeName: z.string().default(''),
  routeType: z.number(),
  routeTypeName: z.string().default(''),
  firstHeardAt: z.number(),
  lastHeardAt: z.number(),
  observationCount: z.number().default(0),
  latestObserver: packetLatestObserverSchema.nullable().optional(),
  scope: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
})
export type BeaconPacketSummary = z.infer<typeof beaconPacketSummarySchema>

export const packetPageSchema = z.object({
  items: z.array(beaconPacketSummarySchema),
  nextCursor: z.number().nullable().optional(),
  hasMore: z.boolean().default(false),
  nextPageCursor: z.string().nullable().optional(),
})
export type BeaconPacketPage = z.infer<typeof packetPageSchema>

const pathLengthSchema = z.object({
  raw: z.string().default(''),
  hashSize: z.number().default(1),
  hopCount: z.number().default(0),
})

const resolvedNodeSchema = z.object({
  id: z.string(),
  name: z.string().nullable().optional(),
  // May be a truncated prefix used for resolution; validate length before use.
  publicKey: z.string(),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
})

const resolvedHopSchema = z.object({
  confidence: z.string(),
  nodes: z.array(resolvedNodeSchema).default([]),
})

const wsPacketSchema = z.object({
  originPubkey: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .nullable()
    .optional(),
  payloadType: z.number(),
  payloadTypeName: z.string().default(''),
  routeType: z.number(),
  routeTypeName: z.string().default(''),
  isFirstObservation: z.boolean().default(false),
  observationCount: z.number().default(0),
  scope: z.string().nullable().optional(),
})

const wsObservationSchema = z.object({
  observerId: z.string(),
  observerName: z.string().nullable().optional(),
  observerPublicKey: z.string().nullable().optional(),
  iata: z.string().nullable().optional(),
  heardAt: z.number(),
  rssi: z.number().nullable().optional(),
  snr: z.number().nullable().optional(),
  sourceBroker: z.string().nullable().optional(),
  pathBytes: z.string().default(''),
  pathLength: pathLengthSchema.default({raw: '', hashSize: 1, hopCount: 0}),
  propagationTimeMs: z.number().default(0),
  resolvedSource: resolvedHopSchema.nullable().optional(),
  resolvedDestination: resolvedHopSchema.nullable().optional().catch(undefined),
  resolvedPath: z.array(resolvedHopSchema).nullable().optional(),
})

export const beaconPacketObservationSchema = z.object({
  packetHash: z.string().regex(/^[0-9a-f]{16}$/i),
  packet: wsPacketSchema,
  observation: wsObservationSchema,
})
export type BeaconPacketObservation = z.infer<typeof beaconPacketObservationSchema>

export const beaconObserverStatusSchema = z.object({
  observerId: z.string(),
  displayName: z.string().nullable().optional(),
  iata: z.string().nullable().optional(),
  online: z.boolean().default(true),
  radio: z.string().nullable().optional(),
  scopes: z.array(z.string()).nullable().default([]),
  uptimeSeconds: z.number().nullable().optional(),
  lastStatusAt: z.number().nullable().optional(),
})
export type BeaconObserverStatus = z.infer<typeof beaconObserverStatusSchema>

export const beaconNodeUpdateSchema = z.object({
  id: z.string().nullable().optional(),
  nodeId: z.string().nullable().optional(),
  publicKey: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  nodeType: z.number().nullable().optional(),
  nodeTypeName: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  lastSeen: z.number().nullable().optional(),
  lastAdvertAt: z.number().nullable().optional(),
  iatas: z.array(iataEntry).default([]),
  isObserver: z.boolean().default(false),
  observerId: z.string().nullable().optional(),
  knownNeighborCount: z.number().default(0),
  neighborIds: z.array(z.string()).optional(),
  stale: z.boolean().default(false),
  locationSource: z.string().nullable().optional(),
})
export type BeaconNodeUpdate = z.infer<typeof beaconNodeUpdateSchema>

const detailObservationSchema = z.object({
  id: z.number(),
  observerId: z.string(),
  observerName: z.string().nullable().optional(),
  iata: z.string().nullable().optional(),
  heardAt: z.number(),
  rssi: z.number().nullable().optional(),
  snr: z.number().nullable().optional(),
  pathBytes: z.string().default(''),
  pathLength: pathLengthSchema.default({raw: '', hashSize: 1, hopCount: 0}),
  resolvedSource: resolvedHopSchema.nullable().optional(),
  resolvedDestination: resolvedHopSchema.nullable().optional(),
  resolvedPath: z.array(resolvedHopSchema).nullable().optional(),
  sourceBroker: z.string().nullable().optional(),
})
export type BeaconDetailObservation = z.infer<typeof detailObservationSchema>

export const beaconChannelSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().nullable().optional(),
  channelHash: z.string(),
  keyKnown: z.boolean(),
  isHashtag: z.boolean(),
})
export const beaconChannelMessagesSchema = z.object({
  items: z
    .array(
      z.object({
        packetHash: z.string().regex(/^[0-9a-f]{16}$/i),
        channelHash: z.string(),
        senderName: z.string().nullable().optional(),
        content: z.string().nullable().optional(),
        sentAt: z.number(),
      }),
    )
    .max(50),
})
export type BeaconChannel = z.infer<typeof beaconChannelSchema>
export type BeaconChannelMessage = z.infer<typeof beaconChannelMessagesSchema>['items'][number]

export const beaconPacketDetailSchema = z.object({
  packetHash: z.string().regex(/^[0-9a-f]{16}$/i),
  originPubkey: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .nullable()
    .optional(),
  firstHeardAt: z.number(),
  lastHeardAt: z.number(),
  observationCount: z.number().default(0),
  observations: z.array(detailObservationSchema).default([]),
})
export type BeaconPacketDetail = z.infer<typeof beaconPacketDetailSchema>

export const beaconObserverDirectoryItemSchema = z.object({
  id: z.string(),
  displayName: z.string().default(''),
  iata: z.string().nullable().optional(),
  status: z.string().default('unknown'),
  observationCount: z.number().default(0),
})
export type BeaconObserverDirectoryItem = z.infer<typeof beaconObserverDirectoryItemSchema>

export const observerDirectoryPageSchema = z.object({
  items: z.array(beaconObserverDirectoryItemSchema),
  nextCursor: z.unknown().nullable().optional(),
  hasMore: z.boolean().default(false),
  nextPageCursor: z.string().nullable().optional(),
})
export type BeaconObserverDirectoryPage = z.infer<typeof observerDirectoryPageSchema>

export const beaconObserverSchema = z.object({
  id: z.string(),
  publicKey: z.string().regex(/^[0-9a-f]{64}$/i),
  displayName: z.string().default(''),
  iata: z.string().nullable().optional(),
  status: z.string().default('unknown'),
  lastSeen: z.number(),
  firmwareVersion: z.string().nullable().optional(),
  observerType: z.string().nullable().optional(),
})
export type BeaconObserver = z.infer<typeof beaconObserverSchema>

export const observerPageSchema = z.object({
  items: z.array(beaconObserverSchema),
  nextCursor: z.unknown().nullable().optional(),
  hasMore: z.boolean().default(false),
  nextPageCursor: z.string().nullable().optional(),
})
export type BeaconObserverPage = z.infer<typeof observerPageSchema>

export const neighborSchema = z.object({
  id: z.string(),
  publicKey: z.string(),
  name: z.string().default(''),
  nodeType: z.number().default(0),
  nodeTypeName: z.string().default(''),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  lastSeen: z.number().default(0),
  snr: z.number().nullable().optional(),
  iata: z.string().nullable().optional(),
})
export type BeaconNeighbor = z.infer<typeof neighborSchema>

export const beaconInfoSchema = z.object({
  serverVersion: z.string().default(''),
  features: z.record(z.string(), z.unknown()).default({}),
})
export type BeaconInfo = z.infer<typeof beaconInfoSchema>

export type WsHello = {v: number; type: 'hello'; serverTime: number; connectionId: string}
export type WsSubscribed = {v: number; type: 'subscribed'; id: string; subscriptionId: string}
export type WsEvent = {v?: number; type: 'event'; event: string; data: unknown}
