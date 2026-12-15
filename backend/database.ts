import {Database} from 'bun:sqlite'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import type {
  Link,
  LogicalPacket,
  Node,
  Observer,
  Presence,
  Reception,
  Snapshot,
  TrafficEvent,
  StationDetails,
} from '../src/shared/types'
import {
  SNAPSHOT_VERSION,
  LINK_WINDOW_MS,
  TRAFFIC_EVENT_WINDOW_MS,
  MAX_TRAFFIC_EVENTS,
  stationDetailsSchema,
} from '../src/shared/api'
import {withinRadius} from '../src/shared/geo'
import {matchesIata} from '../src/shared/regions'
import {siteForScope, boundariesForScope} from './regions'
import {insideBoundaries, boundaryLegFilter} from '../src/shared/regionBoundaries'
import {packetReference} from '../src/shared/packetMetadata'
import {packetMetadata} from './beacon/packetMetadata'
import {
  HIGHLIGHT_ROW_LIMIT,
  HIGHLIGHT_WINDOW_MS,
  selectPacketHighlights,
  type HistoricalObservation,
} from './packetHighlights'
import {highlightProvider, preferBeaconHighlights} from './beacon/highlightProvider'
import {QUALITY_WINDOW_MS} from '../src/shared/linkQuality'
import {aggregateSignals, decorateLinks, type SignalRow, type NeighborRow} from './linkQuality'
import {config, observerPositions, site} from './config'
import {noteFlushed} from './diagnostics'
import type {BeaconNode, BeaconObserver, BeaconPacketSummary} from './beacon/types'

mkdirSync(config.DATA_DIR, {recursive: true})
const db = new Database(join(config.DATA_DIR, 'meshdisplay.db'), {create: true})
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY,uuid TEXT,name TEXT NOT NULL,kind TEXT NOT NULL,lat REAL,lon REAL,lastSeen INTEGER NOT NULL,advertTs INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS nodes_uuid ON nodes(uuid);
CREATE TABLE IF NOT EXISTS node_details(nodeId TEXT PRIMARY KEY, details TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS observers(uuid TEXT PRIMARY KEY,publicKey TEXT UNIQUE,name TEXT NOT NULL,region TEXT NOT NULL,lastSeen INTEGER NOT NULL,status TEXT NOT NULL,firmware TEXT);
CREATE TABLE IF NOT EXISTS packets(hash TEXT PRIMARY KEY,payloadType INTEGER NOT NULL,routeType INTEGER NOT NULL,firstHeard INTEGER NOT NULL,lastHeard INTEGER NOT NULL,obsCount INTEGER NOT NULL,summary TEXT,observers TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS observations(id INTEGER PRIMARY KEY,serverId INTEGER,packetHash TEXT NOT NULL,time INTEGER NOT NULL,observerId TEXT NOT NULL,kind INTEGER NOT NULL,route TEXT NOT NULL,hops INTEGER NOT NULL,hashSize INTEGER NOT NULL DEFAULT 0,rssi REAL,snr REAL,senderId TEXT,lastHop TEXT,resolvedSource TEXT,resolvedConfidence TEXT,resolvedPath TEXT,live INTEGER NOT NULL DEFAULT 0,UNIQUE(packetHash,observerId,time));
CREATE INDEX IF NOT EXISTS observations_time ON observations(time);
CREATE INDEX IF NOT EXISTS observations_packet ON observations(packetHash);
CREATE INDEX IF NOT EXISTS observations_observer ON observations(observerId,time);
CREATE INDEX IF NOT EXISTS packets_last_heard ON packets(lastHeard DESC);
CREATE INDEX IF NOT EXISTS observers_last_seen ON observers(lastSeen DESC);
CREATE TABLE IF NOT EXISTS neighbors(observerId TEXT NOT NULL,peerId TEXT NOT NULL,time INTEGER NOT NULL,snr REAL,PRIMARY KEY(observerId,peerId));
CREATE INDEX IF NOT EXISTS neighbors_time ON neighbors(time);
CREATE TABLE IF NOT EXISTS observer_nodes(observerUuid TEXT PRIMARY KEY,nodeId TEXT NOT NULL,time INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sync_state(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS node_iatas(nodeId TEXT NOT NULL,iata TEXT NOT NULL,lastSeen INTEGER NOT NULL,PRIMARY KEY(nodeId,iata));
CREATE INDEX IF NOT EXISTS node_iatas_code ON node_iatas(iata,nodeId);
CREATE TABLE IF NOT EXISTS observer_iatas(observerId TEXT NOT NULL,iata TEXT NOT NULL,lastSeen INTEGER NOT NULL,PRIMARY KEY(observerId,iata));`)

if (
  !db
    .query<{name: string}, []>('PRAGMA table_info(observations)')
    .all()
    .some((c) => c.name === 'live')
) {
  db.exec('ALTER TABLE observations ADD COLUMN live INTEGER NOT NULL DEFAULT 0')
}
if (
  !db
    .query<{name: string}, []>('PRAGMA table_info(observations)')
    .all()
    .some((c) => c.name === 'hashSize')
) {
  db.exec('ALTER TABLE observations ADD COLUMN hashSize INTEGER NOT NULL DEFAULT 0')
}
if (
  !db
    .query<{name: string}, []>('PRAGMA table_info(observations)')
    .all()
    .some((c) => c.name === 'resolvedPath')
) {
  db.exec('ALTER TABLE observations ADD COLUMN resolvedPath TEXT')
}

if (
  !db
    .query<{name: string}, []>('PRAGMA table_info(observations)')
    .all()
    .some((c) => c.name === 'iata')
)
  db.exec("ALTER TABLE observations ADD COLUMN iata TEXT NOT NULL DEFAULT ''")
db.exec('CREATE INDEX IF NOT EXISTS observations_iata_time ON observations(iata,time)')

db.exec(`CREATE INDEX IF NOT EXISTS observations_conflicts ON observations(packetHash,time)
WHERE resolvedConfidence IN ('ambiguous','conflict')`)

const upNode = db.query(
  `INSERT INTO nodes VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET uuid=coalesce(excluded.uuid,nodes.uuid),name=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.name ELSE nodes.name END,kind=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.kind ELSE nodes.kind END,lat=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.lat ELSE nodes.lat END,lon=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.lon ELSE nodes.lon END,lastSeen=max(nodes.lastSeen,excluded.lastSeen),advertTs=max(nodes.advertTs,excluded.advertTs)`,
)
const upObserver = db.query(
  `INSERT INTO observers VALUES(?,?,?,?,?,?,?) ON CONFLICT(uuid) DO UPDATE SET publicKey=coalesce(excluded.publicKey,observers.publicKey),name=excluded.name,region=excluded.region,lastSeen=max(observers.lastSeen,excluded.lastSeen),status=CASE WHEN excluded.lastSeen>=observers.lastSeen THEN excluded.status ELSE observers.status END,firmware=coalesce(excluded.firmware,observers.firmware)`,
)
const upObserverDirectory = db.query(
  `INSERT INTO observers(uuid,publicKey,name,region,lastSeen,status,firmware) VALUES(?,NULL,?,?,0,?,NULL) ON CONFLICT(uuid) DO UPDATE SET name=CASE WHEN observers.lastSeen=0 THEN excluded.name ELSE observers.name END,region=CASE WHEN observers.lastSeen=0 THEN excluded.region ELSE observers.region END,status=CASE WHEN observers.lastSeen=0 THEN excluded.status ELSE observers.status END`,
)
const upPacket = db.query(
  `INSERT INTO packets VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET payloadType=excluded.payloadType,routeType=excluded.routeType,firstHeard=min(packets.firstHeard,excluded.firstHeard),lastHeard=max(packets.lastHeard,excluded.lastHeard),obsCount=max(packets.obsCount,excluded.obsCount),summary=coalesce(excluded.summary,packets.summary),observers=excluded.observers`,
)
const findObservation = db.query<{id: number}, [string, string, number]>(
  'SELECT id FROM observations WHERE packetHash=? AND observerId=? AND time=?',
)
const insertObservation = db.query(
  `INSERT INTO observations(serverId,packetHash,time,observerId,kind,route,hops,hashSize,rssi,snr,senderId,lastHop,resolvedSource,resolvedConfidence,resolvedPath,live,iata) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT(packetHash,observerId,time) DO UPDATE SET
   serverId=coalesce(observations.serverId,excluded.serverId),
   rssi=coalesce(observations.rssi,excluded.rssi),snr=coalesce(observations.snr,excluded.snr),
   senderId=CASE WHEN observations.resolvedConfidence='conflict' THEN NULL WHEN observations.senderId IS NULL THEN excluded.senderId WHEN excluded.senderId IS NULL OR observations.senderId=excluded.senderId THEN observations.senderId ELSE NULL END,
   lastHop=coalesce(observations.lastHop,excluded.lastHop),
   resolvedSource=coalesce(excluded.resolvedSource,observations.resolvedSource),
   resolvedConfidence=CASE WHEN observations.resolvedConfidence='conflict' OR (observations.senderId IS NOT NULL AND excluded.senderId IS NOT NULL AND observations.senderId<>excluded.senderId) THEN 'conflict' ELSE coalesce(excluded.resolvedConfidence,observations.resolvedConfidence) END,
   hashSize=max(observations.hashSize,excluded.hashSize),
   resolvedPath=coalesce(excluded.resolvedPath,observations.resolvedPath),
   live=max(observations.live,excluded.live),
   iata=CASE WHEN observations.iata='!' THEN '!' WHEN excluded.iata='' THEN observations.iata WHEN observations.iata='' OR observations.iata=excluded.iata THEN excluded.iata ELSE '!' END`,
)
const upNeighbor = db.query(
  'INSERT INTO neighbors VALUES(?,?,?,?) ON CONFLICT(observerId,peerId) DO UPDATE SET time=excluded.time,snr=excluded.snr WHERE excluded.time>=neighbors.time',
)
const linkObserverNode = db.query(
  'INSERT INTO observer_nodes VALUES(?,?,?) ON CONFLICT(observerUuid) DO UPDATE SET nodeId=excluded.nodeId,time=excluded.time WHERE excluded.time>=observer_nodes.time',
)
const observerNodeFor = db.query<{nodeId: string}, [string]>(
  'SELECT nodeId FROM observer_nodes WHERE observerUuid=?',
)
const clearNeighbors = db.query('DELETE FROM neighbors WHERE observerId=?')

const KIND_BY_NUMBER: Record<number, string> = {
  1: 'companion',
  2: 'repeater',
  3: 'room',
  4: 'sensor',
}
const KIND_BY_NAME: Record<string, string> = {
  companion: 'companion',
  repeater: 'repeater',
  room_server: 'room',
  room: 'room',
  sensor: 'sensor',
}

export function beaconKind(nodeType: number, nodeTypeName: string): string {
  return KIND_BY_NUMBER[nodeType] ?? KIND_BY_NAME[nodeTypeName] ?? 'unknown'
}

export type NodeRow = {
  id: string
  uuid: string | null
  name: string
  kind: string
  lat: number | null
  lon: number | null
  lastSeen: number
  advertTs: number
  iatas?: {iata: string; lastHeard: number}[]
  details?: StationDetails
}

/** Store only display-safe fields. Never expose admin lists, arbitrary
 * site metadata, keys, or upstream observation counters. */
export function nodeDetails(n: BeaconNode): StationDetails {
  const mesh = n.meshmapper
  const iata = mesh?.iata?.toUpperCase()
  const details: StationDetails = {}
  if (n.radio) details.radio = n.radio.slice(0, 80)
  if (n.minFirmwareVersion) details.minFirmwareVersion = n.minFirmwareVersion.slice(0, 80)
  if (n.supportsMultibytePaths !== undefined)
    details.supportsMultibytePaths = n.supportsMultibytePaths
  if (n.supportsMultibyteTraces !== undefined)
    details.supportsMultibyteTraces = n.supportsMultibyteTraces
  if (mesh && iata && /^[A-Z0-9]{3}$/.test(iata)) {
    details.meshmapper = {
      iata,
      fetchedAt: mesh.fetchedAt,
      carpeater: mesh.carpeater,
      defaultScope: mesh.defaultScope?.name?.slice(0, 80),
      scopes: mesh.scopes?.slice(0, 12).map((entry) => entry.scope.slice(0, 80)),
    }
  }
  return details
}

export function storeNodeDetails(id: string, details: StationDetails) {
  if (!Object.keys(details).length) return
  const row = db
    .query<{details: string}, [string]>('SELECT details FROM node_details WHERE nodeId=?')
    .get(id)
  const previous = row ? stationDetailsSchema.safeParse(JSON.parse(row.details)) : undefined
  const merged = {...(previous?.success ? previous.data : {}), ...details}
  db.query(
    'INSERT INTO node_details VALUES(?,?) ON CONFLICT(nodeId) DO UPDATE SET details=excluded.details',
  ).run(id, JSON.stringify(merged))
}

export function nodeRow(n: BeaconNode): NodeRow {
  const lat = typeof n.lat === 'number' ? n.lat : null
  const lon = typeof n.lng === 'number' ? n.lng : null
  // A zero coordinate pair means "no fix", never a mapped position.
  const known =
    lat !== null &&
    lon !== null &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    !(lat === 0 && lon === 0)
  return {
    id: n.publicKey.toLowerCase(),
    uuid: n.id,
    name: (n.name || '').slice(0, 80) || n.publicKey.slice(0, 8),
    kind: beaconKind(n.nodeType, n.nodeTypeName),
    lat: known ? lat : null,
    lon: known ? lon : null,
    lastSeen: n.lastSeen,
    advertTs: Math.floor((n.lastAdvertAt ?? n.lastSeen) / 1000),
    iatas: n.iatas,
    details: nodeDetails(n),
  }
}

export const upsertNodes = db.transaction((rows: NodeRow[]) => {
  const start = performance.now()
  for (const n of rows) {
    upNode.run(n.id, n.uuid, n.name, n.kind, n.lat, n.lon, n.lastSeen, n.advertTs)
    if (n.details) storeNodeDetails(n.id, n.details)
    for (const area of n.iatas ?? []) {
      const code = area.iata.toUpperCase()
      if (/^[A-Z0-9]{3}$/.test(code))
        db.query(
          'INSERT INTO node_iatas VALUES(?,?,?) ON CONFLICT(nodeId,iata) DO UPDATE SET lastSeen=max(lastSeen,excluded.lastSeen)',
        ).run(n.id, code, area.lastHeard)
    }
  }
  noteFlushed(rows.length, performance.now() - start, Date.now())
})

export type ObserverRow = {
  uuid: string
  publicKey: string | null
  name: string
  region: string
  lastSeen: number
  status: string
  firmware: string | null
}

export function observerRow(o: BeaconObserver): ObserverRow {
  return {
    uuid: o.id,
    publicKey: o.publicKey.toLowerCase(),
    name: (o.displayName || '').slice(0, 80) || o.publicKey.slice(0, 8),
    region: (o.iata ?? '').slice(0, 16),
    lastSeen: o.lastSeen,
    status: o.status === 'online' ? 'online' : o.status === 'offline' ? 'offline' : 'unknown',
    firmware: o.firmwareVersion?.slice(0, 80) ?? null,
  }
}

export type ObserverDirectoryRow = {
  uuid: string
  name: string
  region: string
  status: string
}

export function noteObserverRegion(id: string, iata: string, at: number) {
  const code = iata.toUpperCase()
  if (/^[A-Z0-9]{3}$/.test(code))
    db.query(
      'INSERT INTO observer_iatas VALUES(?,?,?) ON CONFLICT(observerId,iata) DO UPDATE SET lastSeen=max(lastSeen,excluded.lastSeen)',
    ).run(id, code, at)
}

export const upsertObservers = db.transaction((rows: ObserverRow[]) => {
  const start = performance.now()
  for (const o of rows) {
    upObserver.run(o.uuid, o.publicKey, o.name, o.region, o.lastSeen, o.status, o.firmware)
    if (o.publicKey) noteObserverRegion(o.publicKey, o.region, o.lastSeen)
  }
  noteFlushed(rows.length, performance.now() - start, Date.now())
})

export const upsertObserverDirectory = db.transaction((rows: ObserverDirectoryRow[]) => {
  const start = performance.now()
  for (const o of rows) upObserverDirectory.run(o.uuid, o.name, o.region, o.status)
  noteFlushed(rows.length, performance.now() - start, Date.now())
})

export type PacketRow = {
  hash: string
  payloadType: number
  routeType: number
  firstHeard: number
  lastHeard: number
  obsCount: number
  summary: string | null
  observers: string[]
}

export function packetRow(p: BeaconPacketSummary, observers: string[] = []): PacketRow {
  return {
    hash: p.packetHash.toLowerCase(),
    payloadType: p.payloadType,
    routeType: p.routeType,
    firstHeard: p.firstHeardAt,
    lastHeard: p.lastHeardAt,
    obsCount: p.observationCount,
    summary: null,
    observers: [...new Set(observers)].slice(0, 32),
  }
}

function mergeObservers(existing: string, incoming: string[]): string {
  const set = new Set<string>([...(JSON.parse(existing) as string[]), ...incoming])
  return JSON.stringify([...set].slice(0, 32))
}

const packetObservers = db.query<{observers: string}, [string]>(
  'SELECT observers FROM packets WHERE hash=?',
)

export const upsertPackets = db.transaction((rows: PacketRow[]) => {
  const start = performance.now()
  for (const p of rows) {
    const prev = packetObservers.get(p.hash)?.observers ?? '[]'
    upPacket.run(
      p.hash,
      p.payloadType,
      p.routeType,
      p.firstHeard,
      p.lastHeard,
      p.obsCount,
      p.summary,
      mergeObservers(prev, p.observers),
    )
  }
  noteFlushed(rows.length, performance.now() - start, Date.now())
})

export type ObservationRow = {
  /** Server observation id when known (packet detail); null for live WS rows. */
  serverId: number | null
  packetHash: string
  time: number
  observerId: string
  kind: number
  route: string
  hops: number
  /** Per-hop path hash size in bytes (1, 2 or 3 per the Beacon API). */
  hashSize: number
  rssi: number | null
  snr: number | null
  senderId: string | null
  lastHop: string | null
  resolvedSource: string | null
  resolvedConfidence: string | null
  /** Compact per-hop resolution: JSON array of [confidence, nodeUuid|null]. */
  resolvedPath?: string | null
  live?: boolean
  /** Local arrival time, used for presentation only; not stored as RF time. */
  receivedAt?: number
  iata?: string | null
}

/** Route-type integers from the Beacon API to the display vocabulary. */
export function routeLetter(routeType: number): string {
  return routeType === 2 || routeType === 3 ? 'D' : 'F'
}

export const insertObservations = db.transaction((rows: ObservationRow[]) => {
  const start = performance.now()
  let inserted = 0
  for (const r of rows) {
    const exists = findObservation.get(r.packetHash, r.observerId, r.time)
    const iata = r.iata?.toUpperCase() ?? ''
    const code = /^[A-Z0-9]{3}$/.test(iata) ? iata : ''
    insertObservation.run(
      r.serverId,
      r.packetHash,
      r.time,
      r.observerId,
      r.kind,
      r.route,
      r.hops,
      r.hashSize,
      r.rssi,
      r.snr,
      r.senderId,
      r.lastHop,
      r.resolvedSource,
      r.resolvedConfidence,
      r.resolvedPath ?? null,
      r.live ? 1 : 0,
      code,
    )
    if (code) noteObserverRegion(r.observerId, code, r.time)
    if (!exists) inserted++
    db.query('UPDATE observers SET lastSeen=max(lastSeen,?) WHERE publicKey=?').run(
      r.time,
      r.observerId,
    )
  }
  noteFlushed(rows.length, performance.now() - start, Date.now())
  return inserted
})

export const replaceNeighbors = db.transaction(
  (observerId: string, peers: {id: string; time: number; snr: number | null}[]) => {
    clearNeighbors.run(observerId)
    for (const p of peers) upNeighbor.run(observerId, p.id, p.time, p.snr)
  },
)

/** Co-locate an observer with its associated node radio (Beacon association). */
export const setObserverNode = db.transaction(
  (observerUuid: string, nodeId: string, time: number) => {
    linkObserverNode.run(observerUuid, nodeId, time)
  },
)

export function resolveObserverNode(observerUuid: string): string | null {
  return observerNodeFor.get(observerUuid)?.nodeId ?? null
}

export function resolveObserverUuid(uuid: string): {id: string | null; name: string} | null {
  const row = db
    .query<{id: string | null; name: string}, [string]>(
      'SELECT publicKey AS id,name FROM observers WHERE uuid=?',
    )
    .get(uuid)
  return row ?? null
}

/** Public key for an observer UUID, or null when only directory metadata is known. */
export function resolveObserverKey(uuid: string): string | null {
  const row = db
    .query<{publicKey: string | null}, [string]>('SELECT publicKey FROM observers WHERE uuid=?')
    .get(uuid)
  return row?.publicKey ?? null
}

export function resolveNodeUuid(uuid: string): string | null {
  const row = db.query<{id: string}, [string]>('SELECT id FROM nodes WHERE uuid=?').get(uuid)
  return row?.id ?? null
}

export function readPollWatermark(key: string): number | null {
  return (
    db.query<{value: number}, [string]>('SELECT value FROM sync_state WHERE key=?').get(key)
      ?.value ?? null
  )
}

export function savePollWatermark(key: string, value: number) {
  db.query(
    'INSERT INTO sync_state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=max(value,excluded.value)',
  ).run(key, value)
}

export function knownNode(id: string): NodeRow | null {
  return db.query<NodeRow, [string]>('SELECT * FROM nodes WHERE id=?').get(id) ?? null
}

export function prune() {
  const now = Date.now()
  db.query('DELETE FROM observations WHERE time<?').run(now - config.RETENTION_DAYS * 86400000)
  db.query('UPDATE packets SET summary=NULL WHERE summary IS NOT NULL').run()
  db.query('DELETE FROM packets WHERE lastHeard<?').run(now - config.RETENTION_DAYS * 86400000)
  db.query('DELETE FROM neighbors WHERE time<?').run(now - 86400000)
  db.query('DELETE FROM observer_nodes WHERE time<?').run(now - 86400000)
  db.query('DELETE FROM nodes WHERE lastSeen<?').run(now - 30 * 86400000)
  db.query('DELETE FROM observers WHERE lastSeen<?').run(now - 30 * 86400000)
}

/** Independently derived display state; staleness is never called offline. */
export function presenceOf(status: string, lastSeen: number, now: number): Presence {
  if (status === 'offline') return 'offline'
  if (lastSeen <= 0) return 'unknown'
  const age = now - lastSeen
  if (age < 300000) return 'live'
  if (age < 1800000) return 'recent'
  return 'stale'
}

// The production snapshot refreshes every second. Historical signal aggregation
// is shared across clients, bounded, and refreshed at most once per 30 seconds.
let signalCache:
  {key: string; expires: number; data: ReturnType<typeof aggregateSignals>} | undefined
function historicalSignals(
  ids: Set<string>,
  uuid: Map<string, string>,
  now: number,
  cache: boolean,
  scope = '',
) {
  const region = iataSql(scope)
  const key = scope + '|' + [...ids].sort().join(',')
  if (cache && signalCache?.key === key && now < signalCache.expires) return signalCache.data
  if (!ids.size) return new Map<string, never>()
  const localIds = [...ids]
  const placeholders = localIds.map(() => '?').join(',')
  const rows = db
    .query<SignalRow, (number | string)[]>(
      `SELECT id,observerId,time,kind,route,hops,hashSize,rssi,snr,senderId,lastHop,packetHash,resolvedPath
       FROM observations o
       WHERE o.time>=? AND o.time<=? AND o.snr IS NOT NULL AND o.kind<>9
       AND (o.hops=0 OR o.hashSize IN (2,3))
       AND NOT EXISTS (SELECT 1 FROM observations bad
         WHERE bad.packetHash=o.packetHash AND bad.time>=?
         AND bad.time<=o.time AND bad.resolvedConfidence IN ('ambiguous','conflict'))
       AND o.observerId IN (${placeholders}) ${region.sql}
       ORDER BY o.time DESC,o.id DESC LIMIT 20000`,
    )
    .all(now - QUALITY_WINDOW_MS, now, now - QUALITY_WINDOW_MS, ...localIds, ...region.args)
  const data = aggregateSignals(rows, (id) => uuid.get(id), ids, now)
  if (cache) signalCache = {key, expires: now + 30000, data}
  return data
}

function parseTrafficPath(raw: string | null): [string, string | null][] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value
      .filter(
        (e): e is [string, string | null] =>
          Array.isArray(e) &&
          typeof e[0] === 'string' &&
          (typeof e[1] === 'string' || e[1] === null),
      )
      .slice(0, 24)
  } catch {
    return []
  }
}

type TrafficObservation = Pick<
  Reception,
  'id' | 'observerId' | 'time' | 'kind' | 'hops' | 'senderId' | 'packetHash'
> & {resolvedPath: string | null}

function observationLegs(
  row: TrafficObservation,
  ids: Set<string>,
  resolve: (uuid: string) => string | null,
  scope = '',
): TrafficEvent[] {
  const events: TrafficEvent[] = []
  if (!ids.has(row.observerId)) return events
  let previousId: string | undefined
  const push = (from: string, to: string, confidence: Link['confidence']) => {
    if (!ids.has(from) || !ids.has(to) || from === to) {
      previousId = undefined
      return
    }
    const pair = from + '>' + to
    const packetRef = packetReference(row.packetHash, row.time)
    const id = row.packetHash
      ? row.packetHash + '@' + Math.floor(row.time / 30000) + ':' + pair
      : 'obs:' + row.id + ':' + pair
    const rawMetadata = packetMetadata.get(packetRef)
    const metadata =
      scope && scope !== 'all' && rawMetadata
        ? {
            updatedAt: rawMetadata.updatedAt,
            sender:
              rawMetadata.sender && ids.has(rawMetadata.sender.id) ? rawMetadata.sender : null,
            recipient:
              rawMetadata.recipient && ids.has(rawMetadata.recipient.id)
                ? rawMetadata.recipient
                : null,
            publicMessage:
              !rawMetadata.sender || ids.has(rawMetadata.sender.id)
                ? rawMetadata.publicMessage
                : null,
          }
        : rawMetadata
    events.push({
      id,
      from,
      to,
      heardAt: row.time,
      payloadType: Number.isInteger(row.kind) ? row.kind : null,
      confidence,
      ...(packetRef ? {packetRef, metadata} : {}),
      ...(previousId && previousId !== id ? {previousId} : {}),
    })
    previousId = id
  }
  if (row.hops === 0) {
    if (row.senderId && /^[0-9a-f]{64}$/i.test(row.senderId))
      push(row.senderId, row.observerId, row.kind === 4 ? 'direct-advert' : 'inferred')
    return events
  }
  const resolved = parseTrafficPath(row.resolvedPath)
  if (resolved.length !== row.hops) return events
  const chain = resolved.map(([confidence, uuid]) =>
    confidence === 'high' && uuid ? resolve(uuid) : null,
  )
  chain.push(row.observerId)
  for (let i = 1; i < chain.length; i++) {
    const from = chain[i - 1]
    const to = chain[i]
    if (from && to) push(from, to, 'inferred')
    else previousId = undefined
  }
  return events
}

/** Fast path after committed WebSocket observations: reuse the published
 * geographic scope, read only affected rows, and apply the same
 * attribution and conflict checks as the historical snapshot. */
export function liveTrafficEvents(
  rows: ObservationRow[],
  nodes: Node[],
  now = Date.now(),
  scope = '',
): TrafficEvent[] {
  const ids = new Set(nodes.map((node) => node.id))
  const query = db.query<TrafficObservation & {iata: string}, [string, string, number, number]>(
    `SELECT id,observerId,time,kind,hops,senderId,packetHash,resolvedPath,iata FROM observations o
     WHERE o.packetHash=? AND o.observerId=? AND o.time=? AND o.live=1
     AND (o.hops=0 OR o.hashSize IN (2,3))
     AND NOT EXISTS (SELECT 1 FROM observations bad
       WHERE bad.packetHash=o.packetHash AND bad.time>=? AND bad.time<=o.time
       AND bad.resolvedConfidence IN ('ambiguous','conflict'))`,
  )
  const resolveNode = db.query<{id: string}, [string]>('SELECT id FROM nodes WHERE uuid=?')
  const events = new Map<string, TrafficEvent>()
  for (const row of rows) {
    const receivedAt = row.receivedAt ?? now
    if (
      !row.live ||
      receivedAt < now - TRAFFIC_EVENT_WINDOW_MS ||
      row.time < now - LINK_WINDOW_MS ||
      row.time > now + 5000
    )
      continue
    const stored = query.get(row.packetHash, row.observerId, row.time, now - LINK_WINDOW_MS)
    if (!stored || (scope && !matchesIata(scope, stored.iata))) continue
    for (const event of observationLegs(
      stored,
      ids,
      (uuid) => resolveNode.get(uuid)?.id ?? null,
      scope,
    ))
      events.set(event.id, {...event, receivedAt})
  }
  return [...events.values()].sort((a, b) => a.heardAt - b.heardAt).slice(-MAX_TRAFFIC_EVENTS)
}

/** Only exact observation IATA evidence is used for scoped traffic. Old
 * rows without IATA remain visible through the legacy geographical API. */
function iataSql(scope: string) {
  if (!scope) return {sql: '', args: [] as string[]}
  if (scope === 'all')
    return {sql: " AND iata GLOB '[A-Z0-9][A-Z0-9][A-Z0-9]'", args: [] as string[]}
  const args = scope.split(',')
  return {sql: ' AND iata IN (' + args.map(() => '?').join(',') + ')', args}
}
const highlightCaches = new Map<string, {expires: number; data: Snapshot['highlights']}>()
function localPacketHighlights(
  nodes: Node[],
  nodeByUuid: Map<string, string>,
  now: number,
  scope: string,
  allowedLeg: (from: string, to: string) => boolean,
  boundaryKey: string,
) {
  const region = iataSql(scope)
  const key =
    scope +
    '|' +
    boundaryKey +
    '|' +
    nodes
      .map((n) => n.id + ':' + n.lat + ':' + n.lon)
      .sort()
      .join(',')
  const cached = highlightCaches.get(key)
  if (cached && now < cached.expires) return cached.data
  if (!nodes.length) return []
  const ids = new Set(nodes.map((n) => n.id))
  const rows = db
    .query<TrafficObservation & HistoricalObservation & {hashSize: number}, (number | string)[]>(
      `SELECT id,observerId,time,kind,hops,hashSize,senderId,packetHash,resolvedPath,resolvedConfidence
     FROM observations WHERE time>=? AND time<=? AND observerId IN (${[...ids].map(() => '?').join(',')}) ${region.sql} ORDER BY time DESC,id DESC LIMIT ?`,
    )
    .all(now - HIGHLIGHT_WINDOW_MS, now - 15000, ...ids, ...region.args, HIGHLIGHT_ROW_LIMIT + 1)
  const sampled = rows.length > HIGHLIGHT_ROW_LIMIT
  const resolveLegs = (row: (typeof rows)[number]) =>
    row.hops === 0 || [2, 3].includes(row.hashSize)
      ? observationLegs(row, ids, (uuid) => nodeByUuid.get(uuid) ?? null, scope).filter((leg) =>
          allowedLeg(leg.from, leg.to),
        )
      : []
  const data = selectPacketHighlights(
    rows.slice(0, HIGHLIGHT_ROW_LIMIT),
    nodes,
    resolveLegs,
    now,
    sampled,
  )
  // Candidate selection is bounded, but a selected receiver replay must
  // include every retained observation of that exact packet occurrence.
  const index = data.findIndex((highlight) => highlight.kind === 'observers')
  if (sampled && index >= 0) {
    const [hash, bucket] = data[index].packetRef.split('@')
    const start = Number(bucket) * 30000
    const complete = db
      .query<
        TrafficObservation & HistoricalObservation & {hashSize: number},
        (number | string)[]
      >(
        `SELECT id,observerId,time,kind,hops,hashSize,senderId,packetHash,resolvedPath,resolvedConfidence
         FROM observations WHERE packetHash=? AND time>=? AND time<? AND observerId IN (${[...ids].map(() => '?').join(',')}) ${region.sql}
         ORDER BY time DESC,id DESC`,
      )
      .all(hash, start, start + 30000, ...ids, ...region.args)
    const full = selectPacketHighlights(complete, nodes, resolveLegs, now, true).find(
      (highlight) => highlight.kind === 'observers',
    )
    if (full) data[index] = full
    else data.splice(index, 1)
  }
  highlightCaches.set(key, {expires: now + 300000, data})
  while (highlightCaches.size > 16) highlightCaches.delete(highlightCaches.keys().next().value!)
  return data
}

let upstreamHighlightCache:
  | {
      batch: ReturnType<typeof highlightProvider.get>
      key: string
      expires: number
      data: NonNullable<Snapshot['highlights']>
    }
  | undefined
function packetHighlights(
  nodes: Node[],
  nodeByUuid: Map<string, string>,
  now: number,
  scope: string,
  allowedLeg: (from: string, to: string) => boolean,
  boundaryKey: string,
) {
  const batch = highlightProvider.get(now)
  const key =
    scope +
    '|' +
    boundaryKey +
    '|' +
    nodes
      .map((node) => node.id + ':' + node.lat + ':' + node.lon)
      .sort()
      .join(',')
  let primary: NonNullable<Snapshot['highlights']> = []
  if (batch) {
    if (
      upstreamHighlightCache?.batch === batch &&
      upstreamHighlightCache.key === key &&
      now < upstreamHighlightCache.expires
    )
      primary = upstreamHighlightCache.data
    else {
      const ids = new Set(nodes.map((node) => node.id))
      primary = selectPacketHighlights(
        scope ? batch.rows.filter((row) => row.iata && matchesIata(scope, row.iata)) : batch.rows,
        nodes,
        (row) =>
          row.hops >= 0
            ? observationLegs(row, ids, (uuid) => nodeByUuid.get(uuid) ?? null, scope).filter(
                (leg) => allowedLeg(leg.from, leg.to),
              )
            : [],
        now,
        true,
      )
      upstreamHighlightCache = {batch, key, expires: now + 300000, data: primary}
    }
    primary = primary.filter((item) => now - item.heardAt <= HIGHLIGHT_WINDOW_MS)
  }
  const fallback =
    primary.length === 2
      ? []
      : (localPacketHighlights(nodes, nodeByUuid, now, scope, allowedLeg, boundaryKey) ?? [])
  return preferBeaconHighlights(primary, fallback).filter(
    (item) => now - item.heardAt <= HIGHLIGHT_WINDOW_MS,
  )
}

/** Read only verified Public previews from the in-memory cache, with
 * first reception evidence in the displayed scope; no route resolution is
 * required for a chat message to appear. */
function recentPublicMessages(
  ids: Set<string>,
  scope: string,
  now: number,
): NonNullable<Snapshot['publicMessages']> {
  if (!ids.size) return []
  const region = iataSql(scope)
  const rows = db
    .query<
      {packetHash: string; time: number; observerId: string; senderId: string | null},
      (string | number)[]
    >(
      'SELECT packetHash,time,observerId,senderId FROM observations WHERE kind=5 AND time>=? AND time<=?' +
        region.sql +
        ' ORDER BY time ASC LIMIT 5000',
    )
    .all(now - 90000, now, ...region.args)
  const result = new Map<string, NonNullable<Snapshot['publicMessages']>[number]>()
  for (const row of rows) {
    if (!ids.has(row.observerId)) continue
    const ref = packetReference(row.packetHash, row.time)
    if (!ref || result.has(ref)) continue
    const metadata = packetMetadata.get(ref, now)
    if (!metadata?.publicMessage) continue
    if (scope && scope !== 'all' && metadata.sender && !ids.has(metadata.sender.id)) continue
    // A verified local reception is sufficient for a public message whose
    // original sender is unresolved. Known out-of-scope senders are rejected.
    if (scope && scope !== 'all' && row.senderId && !ids.has(row.senderId)) continue
    result.set(ref, {
      ref,
      firstHeard: row.time,
      sender: metadata.publicMessage.sender,
      preview: metadata.publicMessage.preview,
    })
  }
  return [...result.values()]
    .filter((message) => now - message.firstHeard < 60000)
    .sort((a, b) => a.firstHeard - b.firstHeard)
    .slice(-100)
}
export function snapshot(source: Snapshot['source'], cacheQuality = false, scope = ''): Snapshot {
  const displaySite = siteForScope(scope)
  const memberIds = new Set<string>()
  if (scope) {
    for (const row of db
      .query<{nodeId: string; iata: string}, []>('SELECT nodeId,iata FROM node_iatas')
      .all())
      if (matchesIata(scope, row.iata)) memberIds.add(row.nodeId)
    for (const row of db
      .query<{observerId: string; iata: string}, []>('SELECT observerId,iata FROM observer_iatas')
      .all())
      if (matchesIata(scope, row.iata)) memberIds.add(row.observerId)
  }
  const now = Date.now(),
    all = db.query<Node, []>('SELECT id,name,kind,lat,lon,lastSeen FROM nodes').all()
  const observers = db
    .query<Observer & {uuid: string}, []>(
      `SELECT coalesce(publicKey, uuid) AS id,uuid,name,region,lastSeen,status,firmware,NULL AS batteryMv
       FROM observers ORDER BY lastSeen DESC LIMIT 1000`,
    )
    .all()
    .map((o) => ({...o, presence: presenceOf(o.status, o.lastSeen, now)}))
    .filter((o) => !scope || memberIds.has(o.id) || matchesIata(scope, o.region))
  const byId = new Map(all.map((n) => [n.id, n]))
  const nodeByUuid = new Map(
    db
      .query<{uuid: string; id: string}, []>('SELECT uuid,id FROM nodes WHERE uuid IS NOT NULL')
      .all()
      .map((node) => [node.uuid, node.id]),
  )
  const associatedNodes = new Map(
    db
      .query<{observerUuid: string; nodeId: string}, []>(
        'SELECT observerUuid,nodeId FROM observer_nodes',
      )
      .all()
      .map((row) => [row.observerUuid, row.nodeId]),
  )
  // Reverse observer association: primary node id -> associated observer keys.
  // Built from the same trustworthy Beacon association the observer anchoring
  // below uses, so the frontend places accessories without guessing.
  const observerForNode = new Map<string, string[]>()
  for (const o of observers) {
    if (!/^[0-9a-f]{64}$/i.test(o.id)) continue
    if (scope) {
      memberIds.add(o.id)
      // An observer's membership does not establish membership for its primary radio.
    }
    const p = observerPositions.get(o.id)
    if (p) {
      byId.set(o.id, {
        id: o.id,
        name: o.name,
        kind: 'observer',
        lat: p.lat,
        lon: p.lon,
        lastSeen: o.lastSeen,
      })
      continue
    }
    if (byId.has(o.id)) {
      const n = byId.get(o.id)!
      byId.set(o.id, {...n, lastSeen: Math.max(n.lastSeen, o.lastSeen)})
      // Same-radio observer: trustworthy association where the observer key
      // is the node itself. The primary keeps its data and gains the
      // accessory; no fictitious independent node is created.
      if (n.kind !== 'observer' && associatedNodes.get(o.uuid) === o.id) {
        const list = observerForNode.get(o.id) ?? []
        if (!list.includes(o.id)) list.push(o.id)
        observerForNode.set(o.id, list)
      }
      continue
    }
    // Beacon-associated observer radio: the observer software runs on (or
    // next to) this node, so the node position anchors the observer.
    const nodeId = associatedNodes.get(o.uuid)
    if (nodeId && byId.has(nodeId) && (!scope || memberIds.has(nodeId))) {
      const n = byId.get(nodeId)!
      byId.set(o.id, {
        id: o.id,
        name: o.name,
        kind: 'observer',
        lat: n.lat,
        lon: n.lon,
        lastSeen: Math.max(n.lastSeen, o.lastSeen),
        assoc: nodeId,
      })
      const list = observerForNode.get(nodeId) ?? []
      list.push(o.id)
      observerForNode.set(nodeId, list)
    }
  }
  for (const [nodeId, observerIds] of observerForNode) {
    const n = byId.get(nodeId)
    if (n && n.kind !== 'observer') byId.set(nodeId, {...n, observerIds})
  }
  const geographic = boundariesForScope(scope)
  const fallbackIds = new Set<string>()
  if (geographic.missing.length && geographic.boundaries.length) {
    for (const [table, column] of [
      ['node_iatas', 'nodeId'],
      ['observer_iatas', 'observerId'],
    ])
      for (const row of db
        .query<{id: string; iata: string}, []>('SELECT ' + column + ' AS id,iata FROM ' + table)
        .all())
        if (geographic.missing.includes(row.iata)) fallbackIds.add(row.id)
    for (const o of observers) if (geographic.missing.includes(o.region)) fallbackIds.add(o.id)
  }
  const localNodes = [...byId.values()]
    .filter((n) =>
      scope
        ? memberIds.has(n.id) && n.lat != null && n.lon != null && Math.abs(n.lat) < 85
        : withinRadius(n, site),
    )
    .filter(
      (n) =>
        !geographic.boundaries.length ||
        fallbackIds.has(n.id) ||
        insideBoundaries(geographic.boundaries, n),
    )
    .sort((a, b) => b.lastSeen - a.lastSeen)
  const localIds = new Set(localNodes.map((n) => n.id))
  const nodes = localNodes.slice(0, 500),
    ids = new Set(nodes.map((n) => n.id))
  // Enrich only the already-scoped output inventory. MeshMapper's own IATA
  // is independent of observed node membership and must also match.
  if (ids.size) {
    const details = db
      .query<{nodeId: string; details: string}, string[]>(
        'SELECT nodeId,details FROM node_details WHERE nodeId IN (' +
          [...ids].map(() => '?').join(',') +
          ')',
      )
      .all(...ids)
    const byNode = new Map(details.map((row) => [row.nodeId, row.details]))
    for (const node of nodes) {
      const raw = byNode.get(node.id)
      if (!raw) continue
      const parsed = stationDetailsSchema.safeParse(JSON.parse(raw))
      if (!parsed.success) continue
      if (scope && parsed.data.meshmapper && !matchesIata(scope, parsed.data.meshmapper.iata))
        delete parsed.data.meshmapper
      if (Object.keys(parsed.data).length) node.details = parsed.data
    }
  }
  const boundaryFallbackIds = nodes
    .filter((n) => fallbackIds.has(n.id) && !insideBoundaries(geographic.boundaries, n))
    .map((n) => n.id)
  const allowedLeg = boundaryLegFilter(geographic.boundaries, nodes, boundaryFallbackIds)
  if (geographic.boundaries.length) {
    for (const n of nodes)
      if (n.observerIds) n.observerIds = n.observerIds.filter((id) => ids.has(id))
  }
  const region = iataSql(scope)
  const observerScope = scope
    ? ' AND observerId IN (' +
      (ids.size ? [...ids].map(() => '?').join(',') : 'NULL') +
      ')' +
      region.sql
    : ''
  const observerArgs = scope ? [...ids, ...region.args] : []
  const recent = db
    .query<Reception, (number | string)[]>(
      'SELECT id,observerId,time,kind,route,hops,rssi,snr,senderId,lastHop,packetHash FROM observations WHERE time>=?' +
        observerScope +
        ' ORDER BY time DESC,id DESC LIMIT 100',
    )
    .all(now - 60000, ...observerArgs)
  const links: Link[] = []
  // Arches are individual radio jumps, each confirmed against the node
  // database and nowhere else. A zero-hop observation is a direct jump:
  // the observer heard the sender itself, certain, no prefixes involved.
  // A relayed observation contributes one arch per path leg whose both ends
  // resolve to exactly one node each (Beacon confidence "high" with a single
  // node); a leg touching an ambiguous, unresolvable or missing hop draws
  // nothing, as does anything after it that cannot anchor both ends.
  // 1-byte relayed hashes never reach storage. Every arch fades out over
  // LINK_WINDOW_MS unless a new packet refreshes the pair.
  const seenPairs = new Set<string>()
  const trafficEvents: TrafficEvent[] = []
  const seenEvents = new Set<string>()
  const linkCandidates = db
    .query<Reception & {resolvedPath: string | null}, (number | string)[]>(
      `SELECT id,observerId,time,kind,route,hops,hashSize,rssi,snr,senderId,lastHop,packetHash,resolvedPath FROM observations o
       WHERE o.time>=? AND (o.hops = 0 OR o.hashSize IN (2,3))
       AND NOT EXISTS (SELECT 1 FROM observations bad
         WHERE bad.packetHash = o.packetHash AND bad.time >= ?
         AND bad.time <= o.time AND bad.resolvedConfidence IN ('ambiguous','conflict'))
       ${observerScope} ORDER BY o.time DESC,o.id DESC LIMIT 1000`,
    )
    .all(now - LINK_WINDOW_MS, now - LINK_WINDOW_MS, ...observerArgs)
  for (const row of linkCandidates) {
    for (const event of observationLegs(row, ids, (uuid) => nodeByUuid.get(uuid) ?? null, scope)) {
      if (!allowedLeg(event.from, event.to)) continue
      if (
        event.heardAt >= now - TRAFFIC_EVENT_WINDOW_MS &&
        event.heardAt <= now &&
        trafficEvents.length < MAX_TRAFFIC_EVENTS &&
        !seenEvents.has(event.id)
      ) {
        seenEvents.add(event.id)
        trafficEvents.push(event)
      }
      const pair = event.from + '>' + event.to
      if (seenPairs.has(pair)) continue
      seenPairs.add(pair)
      links.push({
        id: pair + '@' + event.heardAt,
        from: event.from,
        to: event.to,
        time: event.heardAt,
        confidence: event.confidence,
        payloadType: event.payloadType,
      })
    }
  }
  const signalData = historicalSignals(ids, nodeByUuid, now, cacheQuality, scope)
  // Neighbor records have no observation IATA: never mix them into a specific scope.
  const neighborRows =
    scope && scope !== 'all'
      ? []
      : db
          .query<NeighborRow, [number]>(
            'SELECT observerId,peerId,time,snr FROM neighbors WHERE time>=? AND snr IS NOT NULL ORDER BY time DESC LIMIT 10000',
          )
          .all(now - QUALITY_WINDOW_MS)
  const presentation = decorateLinks(links, signalData, neighborRows, ids, now)
  const packets = db
    .query<LogicalPacket, [number]>(
      `SELECT 'pkt:' || hash AS id, hash, firstHeard AS firstTime, lastHeard AS lastTime,
        observers, payloadType AS kinds, obsCount AS receptions
       FROM packets WHERE lastHeard>=? ORDER BY lastHeard DESC LIMIT 50`,
    )
    .all(now - 3600000)
    .map((p) => ({
      ...p,
      observers: JSON.parse(p.observers as unknown as string) as string[],
      kinds: [p.kinds as unknown as number],
    }))
  const count =
    db
      .query<{n: number}, [number]>('SELECT count(*) AS n FROM observations WHERE time>=?')
      .get(now - 60000)?.n ?? 0
  const last =
    db.query<{time: number}, []>('SELECT time FROM observations ORDER BY time DESC LIMIT 1').get()
      ?.time ?? null
  // Site-local counters consider only observers whose merged position falls
  // inside the configured radius; everything else stays global.
  const localObserverIds = [
    ...new Set(observers.filter((o) => localIds.has(o.id)).map((o) => o.id)),
  ]
  let siteReceptionsPerMinute = 0
  if (localObserverIds.length > 0) {
    const placeholders = localObserverIds.map(() => '?').join(',')
    siteReceptionsPerMinute =
      db
        .query<{n: number}, (number | string)[]>(
          `SELECT count(*) AS n FROM observations WHERE time>=? AND observerId IN (${placeholders}) ${region.sql}`,
        )
        .get(now - 60000, ...localObserverIds, ...region.args)?.n ?? 0
  }
  return {
    version: SNAPSHOT_VERSION,
    site: displaySite,
    boundaries: geographic.boundaries,
    boundaryFallbackIds,
    source,
    publicMessages: recentPublicMessages(ids, scope, now),
    nodes,
    observers: geographic.boundaries.length ? observers.filter((o) => ids.has(o.id)) : observers,
    recent:
      scope && scope !== 'all'
        ? recent.map((row) => ({
            ...row,
            senderId: row.senderId && ids.has(row.senderId) ? row.senderId : null,
            lastHop: row.lastHop && ids.has(row.lastHop) ? row.lastHop : null,
          }))
        : recent,
    links: presentation.links.filter((l) => allowedLeg(l.from, l.to)),
    trafficEvents: trafficEvents.sort((a, b) => a.heardAt - b.heardAt),
    highlights: packetHighlights(
      nodes,
      nodeByUuid,
      now,
      scope,
      allowedLeg,
      JSON.stringify(geographic.boundaries),
    ),
    directorSubjects:
      scope && scope !== 'all'
        ? undefined
        : highlightProvider.get(now)?.subjects.filter((subject) => ids.has(subject.nodeId)),
    qualityLinks: presentation.qualityLinks.filter((l) => allowedLeg(l.from, l.to)),
    // Packet summary rows contain global counts, not per-IATA evidence.
    // Scoped displays consume the exact regional observations instead.
    packets: scope ? [] : packets,
    siteStats: {
      nodes: localNodes.length,
      liveObservers: observers.filter((o) => localIds.has(o.id) && o.presence === 'live').length,
      receptionsPerMinute: siteReceptionsPerMinute,
    },
    receptionsPerMinute: scope ? siteReceptionsPerMinute : count,
    lastPacket: scope ? (recent[0]?.time ?? null) : last,
    generatedAt: now,
  }
}
export function closeDatabase() {
  db.close()
}
