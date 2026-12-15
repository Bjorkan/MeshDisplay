import {config, site} from '../config'
import {regionCatalog, updateRegionCatalog, updateRegionBoundary} from '../regions'
import {withinRadius} from '../../src/shared/geo'
import {
  insertObservations,
  replaceNeighbors,
  knownNode,
  readPollWatermark,
  savePollWatermark,
  nodeRow,
  nodeDetails,
  storeNodeDetails,
  observerRow,
  packetRow,
  resolveNodeUuid,
  resolveObserverKey,
  setObserverNode,
  upsertNodes,
  upsertObserverDirectory,
  upsertObservers,
  upsertPackets,
  type NodeRow,
  type ObservationRow,
  type ObserverDirectoryRow,
} from '../database'
import {
  noteDroppedDb,
  noteDroppedQueue,
  noteQueued,
  noteWsPacket,
  noteRejected,
  readDiagnostics,
  type DiagnosticsSnapshot,
} from '../diagnostics'
import {createBeaconClient, BeaconHttpError, type FetchFn} from './client'
import {startBeaconStream} from './stream'
import {approvedPublicChannel, packetMetadata} from './packetMetadata'
import type {BeaconChannel} from './types'
import {packetReference} from '../../src/shared/packetMetadata'
import {highlightProvider, MAX_DETAIL_ROWS} from './highlightProvider'
import type {
  BeaconDetailObservation,
  BeaconNode,
  BeaconPacketObservation,
  BeaconPacketSummary,
} from './types'

const FULL_KEY = /^[0-9a-f]{64}$/i

/**
 * Single high-confidence resolved source → sender public key. Anything else
 * (ambiguous, none, multiple, truncated prefixes) yields no attribution:
 * an unresolved path is shown as a pulse, never a link.
 */
export function singleHighSource(
  resolved: {confidence: string; nodes: {publicKey: string; id?: string}[]} | null | undefined,
): string | null {
  if (!resolved || resolved.confidence !== 'high' || resolved.nodes.length !== 1) return null
  const node = resolved.nodes[0]!
  const key = node.publicKey.toLowerCase()
  if (FULL_KEY.test(key)) return key
  const full = node.id ? resolveNodeUuid(node.id) : null
  return full && /^[0-9a-f]+$/.test(key) && full.startsWith(key) ? full : null
}

export function lastHopFromPath(pathBytes: string, hashSize: number): string | null {
  if (!pathBytes || hashSize < 1) return null
  const tail = pathBytes.slice(-hashSize * 2).toLowerCase()
  return /^[0-9a-f]+$/.test(tail) && tail.length > 0 ? tail : null
}

/**
 * What may enter the database. A direct reception (zero hops, no prior jumps)
 * is certain — the reporting observer heard the sender itself — so it is
 * always stored, even with a 1-byte path hash. Relayed observations are only
 * stored with 2- or 3-byte hashes; 1-byte relayed paths are ambiguous by
 * construction and never logged.
 */
export function isUsableObservation(hopCount: number, hashSize: number): boolean {
  return hopCount === 0 || hashSize === 2 || hashSize === 3
}

/**
 * Compact per-hop resolution for storage: [[confidence, nodeUuid|null], ...]
 * in path order. Only "high" with a single node can later confirm a jump.
 */
function packResolvedPath(
  resolvedPath: {confidence: string; nodes: {id: string}[]}[] | null | undefined,
): string | null {
  if (!resolvedPath?.length) return null
  return JSON.stringify(
    resolvedPath
      .slice(0, 24)
      .map((h) => [h.confidence, h.nodes.length === 1 ? h.nodes[0].id : null]),
  ).slice(0, 4096)
}

export function adaptWsObservation(
  e: BeaconPacketObservation,
  observerPublicKey: string,
): ObservationRow | null {
  const hops = e.observation.pathLength.hopCount
  const hashSize = e.observation.pathLength.hashSize
  if (!isUsableObservation(hops, hashSize)) return null
  const resolved = e.observation.resolvedSource
  const senderId = e.packet.originPubkey?.toLowerCase() ?? singleHighSource(resolved)
  return {
    serverId: null,
    packetHash: e.packetHash.toLowerCase(),
    time: e.observation.heardAt,
    iata: e.observation.iata,
    observerId: observerPublicKey.toLowerCase(),
    kind: e.packet.payloadType,
    route: e.packet.routeType === 2 || e.packet.routeType === 3 ? 'D' : 'F',
    hops,
    hashSize,
    rssi: e.observation.rssi ?? null,
    snr: e.observation.snr ?? null,
    senderId,
    lastHop: lastHopFromPath(e.observation.pathBytes, hashSize),
    resolvedSource: resolved ? JSON.stringify(resolved).slice(0, 2048) : null,
    resolvedConfidence: resolved?.confidence ?? null,
    resolvedPath: packResolvedPath(e.observation.resolvedPath),
    live: true,
  }
}

export function adaptDetailObservation(
  packetHash: string,
  kind: number,
  route: string,
  originPubkey: string | null,
  observerPublicKey: string,
  o: BeaconDetailObservation,
): ObservationRow | null {
  const hops = o.pathLength.hopCount
  const hashSize = o.pathLength.hashSize
  if (!isUsableObservation(hops, hashSize)) return null
  const senderId =
    originPubkey && FULL_KEY.test(originPubkey)
      ? originPubkey.toLowerCase()
      : singleHighSource(o.resolvedSource ?? null)
  const resolved = o.resolvedSource
    ? JSON.stringify({
        confidence: o.resolvedSource.confidence,
        nodes: o.resolvedSource.nodes.slice(0, 5).map((n) => n.publicKey),
      }).slice(0, 2048)
    : null
  return {
    serverId: o.id,
    packetHash: packetHash.toLowerCase(),
    time: o.heardAt,
    iata: o.iata,
    observerId: observerPublicKey.toLowerCase(),
    kind,
    route,
    hops,
    hashSize,
    rssi: o.rssi ?? null,
    snr: o.snr ?? null,
    senderId,
    lastHop: lastHopFromPath(o.pathBytes, hashSize),
    resolvedSource: resolved,
    resolvedConfidence: o.resolvedSource?.confidence ?? null,
    resolvedPath: packResolvedPath(o.resolvedPath),
  }
}

export function adaptNodeUpdate(u: {
  id?: string | null
  nodeId?: string | null
  publicKey?: string | null
  observerId?: string | null
  name?: string | null
  nodeType?: number | null
  nodeTypeName?: string | null
  lat?: number | null
  lng?: number | null
  lastSeen?: number | null
  lastAdvertAt?: number | null
  iatas?: BeaconNode['iatas']
}): NodeRow | null {
  if (!u.publicKey || !FULL_KEY.test(u.publicKey)) return null
  const previous = knownNode(u.publicKey.toLowerCase())
  const seen = u.lastSeen ?? Date.now()
  const row = nodeRow({
    id: u.id ?? u.nodeId ?? previous?.uuid ?? u.publicKey,
    publicKey: u.publicKey,
    name: u.name ?? previous?.name ?? '',
    nodeType: u.nodeType ?? 0,
    nodeTypeName: u.nodeTypeName ?? '',
    lat: u.lat === undefined ? previous?.lat : u.lat,
    lng: u.lng === undefined ? previous?.lon : u.lng,
    lastSeen: seen,
    lastAdvertAt: u.lastAdvertAt ?? (previous ? previous.advertTs * 1000 : seen),
    firstSeen: seen,
    iatas: u.iatas ?? [],
    isObserver: false,
    knownNeighborCount: 0,
    stale: false,
  })
  if (u.nodeType == null && !u.nodeTypeName && previous) row.kind = previous.kind
  if (!u.id && !u.nodeId && !previous?.uuid) row.uuid = null
  return row
}

export type BeaconDetails = {
  connection: 'unconfigured' | 'connecting' | 'connected' | 'offline'
  subscribed: boolean
  reconnectAttempt: number
  lastEventAt: number | null
  lastPollAt: number | null
  diagnostics: DiagnosticsSnapshot
}

const MAX_QUEUE = 5000
const FLUSH_INTERVAL_MS = 250
const FLUSH_MIN_ITEMS = 200
const PENDING_UUID_CAP = 200

function parseIatas(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
}

function classifyError(e: unknown): 'http' | 'timeout' | 'too-large' | 'schema' {
  if (e instanceof BeaconHttpError) return e.status === 0 ? 'timeout' : 'http'
  if (e instanceof Error && (e.name === 'TimeoutError' || /timed out|timeout/i.test(e.message)))
    return 'timeout'
  if (e instanceof Error && e.name === 'BeaconBodyTooLargeError') return 'too-large'
  return 'schema'
}

/**
 * Beacon ingest: REST bootstrap + periodic polls + live WebSocket stream.
 * Authoritative store stays SQLite; Beacon is the only upstream. Fresh
 * observations flow through a bounded batch queue; node/observer/packet
 * metadata upserts immediately (low rate).
 */
export function startBeaconSync(
  onChange: () => void,
  overrides?: {
    fetchFn?: FetchFn
    pollIntervalMs?: number
    onLiveRows?: (rows: ObservationRow[]) => void
    allRegions?: boolean
  },
) {
  const enabled = config.BEACON_URL !== ''
  let lastPollAt: number | null = null
  let stopping = false
  let notBefore = 0
  let polling = false

  if (!enabled) {
    const details = (): BeaconDetails => ({
      connection: 'unconfigured',
      subscribed: false,
      reconnectAttempt: 0,
      lastEventAt: null,
      lastPollAt: null,
      diagnostics: readDiagnostics(),
    })
    return {
      state: () => 'unconfigured' as const,
      details,
      ensureBorders: () => {},
      stop: async () => {},
    }
  }

  const iatas =
    overrides?.allRegions || /^(all|\*)$/i.test(config.BEACON_IATAS.trim())
      ? []
      : parseIatas(config.BEACON_IATAS)
  const checkpointKey = JSON.stringify([config.BEACON_URL, [...iatas].sort()])
  lastPollAt = readPollWatermark(checkpointKey) ?? Date.now() - 600000
  savePollWatermark(checkpointKey, lastPollAt)
  const client = createBeaconClient({
    baseUrl: config.BEACON_URL,
    apiKey: config.BEACON_API_KEY || undefined,
    timeoutMs: config.BEACON_TIMEOUT_MS,
    fetchFn: overrides?.fetchFn,
  })

  const borderDue = new Map<string, number>()
  const borderQueue = new Set<string>()
  let fetchingBorders = false
  async function fetchBorders() {
    if (fetchingBorders || stopping) return
    fetchingBorders = true
    try {
      for (const code of borderQueue) {
        borderQueue.delete(code)
        if (stopping) break
        borderDue.set(code, Date.now() + 10 * 60000)
        try {
          const feature = await client.getIataBorder(code)
          if (stopping) break
          updateRegionBoundary(code, feature?.geometry ?? null)
          borderDue.set(code, Date.now() + 86400000)
          onChange()
        } catch (error) {
          if (error instanceof BeaconHttpError && error.status === 404) {
            updateRegionBoundary(code, null)
            borderDue.set(code, Date.now() + 86400000)
            onChange()
          } else if (error instanceof BeaconHttpError && error.status === 429) {
            borderDue.set(code, Date.now() + Math.max(600, error.retryAfterSec ?? 0) * 1000)
            break
          }
        }
      }
    } finally {
      fetchingBorders = false
    }
  }
  function ensureBorders(scope: string) {
    if (!scope || scope === 'all' || stopping) return
    for (const code of scope.split(',')) {
      if (/^[A-Z0-9]{3}$/.test(code) && (borderDue.get(code) ?? 0) <= Date.now()) {
        borderQueue.add(code)
        borderDue.set(code, Date.now() + 600000)
      }
    }
    void fetchBorders()
  }
  // UUID (Beacon row id) -> public key, seeded from the database on boot.
  const observerKeys = new Map<string, string>()
  const pendingObserverEvents: {uuid: string; resolve: (key: string) => void}[] = []
  const resolving = new Map<string, Promise<string | null>>()

  const queue: ObservationRow[] = []
  let consecutiveDbFailures = 0
  const lookupName = (id: string) => knownNode(id)?.name
  const detailQueue = new Map<string, {hash: string; queuedAt: number}>()
  const detailSeen = new Map<string, number>()
  let enriching = false
  let enrichNotBefore = 0
  let publicChannel: BeaconChannel | undefined
  let publicVerifiedAt = 0
  let publicNotBefore = 0

  // One bounded, coalesced metadata lookup per recent packet occurrence.
  // Share the existing HTTP client's rate limit and in-flight requests.
  function queueMetadata(row: ObservationRow) {
    const ref = packetReference(row.packetHash, row.time)
    const now = Date.now()
    if (!ref || Math.abs(now - row.time) > 30000 || detailSeen.has(ref)) return
    if (detailQueue.size >= 64) return
    detailSeen.set(ref, now)
    detailQueue.set(ref, {hash: row.packetHash, queuedAt: now})
  }
  async function enrichMetadata() {
    if (stopping || enriching || polling || Date.now() < enrichNotBefore) return
    const now = Date.now()
    for (const [ref, at] of detailSeen) if (now - at > 90000) detailSeen.delete(ref)
    for (const [ref, item] of detailQueue) {
      detailQueue.delete(ref)
      if (now - item.queuedAt > 15000) continue
      enriching = true
      try {
        const detail = await client.getPacketDetail(item.hash)
        if (!stopping && detail.packetHash.toLowerCase() === item.hash.toLowerCase()) {
          packetMetadata.detail(detail, lookupName, resolveNodeUuid)
          onChange()
        }
      } catch (error) {
        enrichNotBefore =
          Date.now() +
          (error instanceof BeaconHttpError && error.status === 429
            ? Math.max(1000, (error.retryAfterSec ?? 5) * 1000)
            : 5000)
      } finally {
        enriching = false
      }
      break
    }
  }

  async function enrichPublicMessages() {
    const now = Date.now()
    if (
      stopping ||
      polling ||
      enriching ||
      now < publicNotBefore ||
      !packetMetadata.hasRecentGroups(now)
    )
      return
    enriching = true
    publicNotBefore = now + 1500
    try {
      if (!publicChannel || now - publicVerifiedAt > 60000) {
        const explicit = config.PUBLIC_CHAT_CHANNEL_ID
        const candidates = explicit
          ? [await client.getChannel(explicit)]
          : await client.listPublicChannels().then((page) => (page.hasMore ? [] : page.items))
        const approved = candidates.filter((channel) =>
          approvedPublicChannel(channel, explicit || channel.id),
        )
        publicVerifiedAt = Date.now()
        publicChannel = approved.length === 1 ? approved[0] : undefined
        if (!publicChannel) {
          publicNotBefore = Date.now() + 60000
          return
        }
      }
      const messages = await client.listChannelMessages(
        publicChannel.id,
        iatas.length ? iatas.join(',') : undefined,
      )
      if (
        !stopping &&
        packetMetadata.publicMessages(publicChannel, publicChannel.id, messages.items)
      )
        onChange()
    } catch (error) {
      publicNotBefore =
        Date.now() +
        (error instanceof BeaconHttpError && error.status === 429
          ? Math.max(1000, (error.retryAfterSec ?? 5) * 1000)
          : 15000)
    } finally {
      enriching = false
    }
  }

  function flush() {
    if (!queue.length) return
    const items = queue.splice(0, queue.length)
    try {
      insertObservations(items)
    } catch {
      consecutiveDbFailures += 1
      if (consecutiveDbFailures >= 3) {
        consecutiveDbFailures = 0
        noteDroppedDb(items.length)
      } else {
        queue.unshift(...items)
      }
      noteQueued(queue.length)
      console.error('Reception persistence failed')
      return
    }
    consecutiveDbFailures = 0
    noteQueued(queue.length)
    onChange()
    try {
      overrides?.onLiveRows?.(items)
      for (const row of items) queueMetadata(row)
    } catch (error) {
      // Persisted rows remain available through snapshot recovery.
      console.error('Live traffic publication failed', error)
    }
  }

  function enqueue(row: ObservationRow) {
    if (stopping) return
    if (queue.length >= MAX_QUEUE) {
      noteDroppedQueue()
      return
    }
    queue.push(row)
    noteQueued(queue.length)
    if (queue.length >= FLUSH_MIN_ITEMS) flush()
  }

  async function ensureObserverKey(uuid: string): Promise<string | null> {
    const cached = observerKeys.get(uuid)
    if (cached) return cached
    const known = resolveObserverKey(uuid)
    if (known) {
      observerKeys.set(uuid, known)
      return known
    }
    const pending = resolving.get(uuid)
    if (pending) return pending
    const task = (async () => {
      try {
        const detail = await client.getObserver(uuid)
        if (stopping) return null
        const key = detail.publicKey.toLowerCase()
        observerKeys.set(uuid, key)
        upsertObservers([observerRow(detail)])
        for (let i = pendingObserverEvents.length - 1; i >= 0; i--) {
          const p = pendingObserverEvents[i]!
          if (p.uuid === uuid) {
            pendingObserverEvents.splice(i, 1)
            p.resolve(key)
          }
        }
        return key
      } catch (e) {
        noteRejected(classifyError(e))
        return null
      } finally {
        for (let i = pendingObserverEvents.length - 1; i >= 0; i--) {
          if (pendingObserverEvents[i]!.uuid === uuid) {
            pendingObserverEvents.splice(i, 1)
            noteDroppedQueue()
          }
        }
      }
    })()
    resolving.set(uuid, task)
    try {
      return await task
    } finally {
      resolving.delete(uuid)
    }
  }

  function handleWsObservation(
    e: Parameters<Parameters<typeof startBeaconStream>[2]['onPacketObservation']>[0],
  ) {
    if (stopping) return
    noteWsPacket()
    const receivedAt = Date.now()
    if (
      !isUsableObservation(e.observation.pathLength.hopCount, e.observation.pathLength.hashSize)
    ) {
      noteRejected('path-hash')
      return
    }
    const uuid = e.observation.observerId
    const key =
      e.observation.observerPublicKey && FULL_KEY.test(e.observation.observerPublicKey)
        ? e.observation.observerPublicKey.toLowerCase()
        : (observerKeys.get(uuid) ?? resolveObserverKey(uuid))
    const row = key ? adaptWsObservation(e, key) : null
    packetMetadata.observe(e, lookupName, resolveNodeUuid, receivedAt)
    if (row) {
      row.receivedAt = receivedAt
      const existing = resolveObserverKey(uuid)
      if (!existing) {
        upsertObservers([
          {
            uuid,
            publicKey: key,
            name: (e.observation.observerName || key!.slice(0, 8)).slice(0, 80),
            region: (e.observation.iata ?? '').slice(0, 16),
            lastSeen: row.time,
            status: 'unknown',
            firmware: null,
          },
        ])
      }
      enqueue(row)
      upsertPackets([
        packetRow(
          {
            packetHash: row.packetHash,
            payloadType: e.packet.payloadType,
            payloadTypeName: e.packet.payloadTypeName,
            routeType: e.packet.routeType,
            routeTypeName: e.packet.routeTypeName,
            firstHeardAt: row.time,
            lastHeardAt: row.time,
            observationCount: e.packet.observationCount,
          },
          [row.observerId],
        ),
      ])
      return
    }
    // Unresolvable observer (or dropped path hash): resolve async, else drop.
    if (key) return // adapter dropped it deliberately (path-hash rule)
    if (pendingObserverEvents.length >= PENDING_UUID_CAP) {
      noteDroppedQueue()
      return
    }
    pendingObserverEvents.push({
      uuid,
      resolve: (k) => {
        const r = adaptWsObservation(e, k)
        if (r) enqueue({...r, receivedAt})
      },
    })
    void ensureObserverKey(uuid)
  }

  let detailNodes: BeaconNode[] = []
  let nodeDetailCursor = 0
  let enrichingNodes = false
  let nodeDetailNotBefore = 0
  let neighborNodes: BeaconNode[] = []
  let neighborCursor = 0
  let refreshingNeighbors = false
  let neighborNotBefore = 0
  function updateNeighborInventory(nodes: BeaconNode[]) {
    detailNodes = nodes
      .filter((n) => n.nodeTypeName === 'repeater' || n.nodeType === 2)
      .sort((a, b) => a.id.localeCompare(b.id))
    nodeDetailCursor %= Math.max(1, detailNodes.length)
    neighborNodes = nodes
      .filter(
        (n) =>
          n.knownNeighborCount > 0 && withinRadius({lat: n.lat ?? null, lon: n.lng ?? null}, site),
      )
      .sort((a, b) => a.id.localeCompare(b.id))
    neighborCursor %= Math.max(1, neighborNodes.length)
  }
  async function refreshNodeDetails() {
    if (
      stopping ||
      enrichingNodes ||
      !detailNodes.length ||
      Date.now() < Math.max(notBefore, nodeDetailNotBefore)
    )
      return
    enrichingNodes = true
    try {
      // Bounded background directory enrichment, never an API call per frame.
      for (let i = 0; i < Math.min(4, detailNodes.length) && !stopping; i++) {
        const node = detailNodes[nodeDetailCursor++ % detailNodes.length]
        const detail = await client.getNode(node.id)
        if (stopping) return
        if (detail.publicKey.toLowerCase() === node.publicKey.toLowerCase())
          storeNodeDetails(node.publicKey.toLowerCase(), nodeDetails(detail))
      }
      onChange()
    } catch (e) {
      if (e instanceof BeaconHttpError && e.status === 429)
        nodeDetailNotBefore = Date.now() + (e.retryAfterSec ?? 60) * 1000
      noteRejected(classifyError(e))
    } finally {
      enrichingNodes = false
    }
  }
  async function refreshNeighbors() {
    if (
      stopping ||
      refreshingNeighbors ||
      !neighborNodes.length ||
      Date.now() < Math.max(notBefore, neighborNotBefore)
    )
      return
    refreshingNeighbors = true
    try {
      // Bounded round-robin, not one HTTP call per node on each snapshot.
      for (let i = 0; i < Math.min(12, neighborNodes.length) && !stopping; i++) {
        const node = neighborNodes[neighborCursor++ % neighborNodes.length]
        const peers = await client.getNodeNeighbors(node.id)
        if (stopping) return
        replaceNeighbors(
          node.publicKey.toLowerCase(),
          peers
            .filter((p) => FULL_KEY.test(p.publicKey) && p.lastSeen > 0)
            .map((p) => ({
              id: p.publicKey.toLowerCase(),
              time: p.lastSeen,
              snr: p.snr ?? null,
            })),
        )
      }
      onChange()
    } catch (e) {
      if (e instanceof BeaconHttpError && e.status === 429)
        neighborNotBefore = Date.now() + (e.retryAfterSec ?? 60) * 1000
      noteRejected(classifyError(e))
    } finally {
      refreshingNeighbors = false
    }
  }

  async function refreshRegions() {
    try {
      const rows = await client.listIatas()
      if (!stopping) {
        updateRegionCatalog(rows)
        onChange()
      }
    } catch (error) {
      noteRejected(classifyError(error))
    }
  }
  async function boot() {
    if (overrides?.allRegions) await refreshRegions()
    try {
      const nodes = await client.collectNodes({
        iatas: iatas.length ? iatas.join(',') : undefined,
        neighbors: true,
      })
      if (stopping) return
      const rows = nodes.map(nodeRow)
      upsertNodes(rows)
      updateNeighborInventory(nodes)
      for (const n of nodes) {
        if (n.observerId) {
          try {
            setObserverNode(n.observerId, n.publicKey.toLowerCase(), n.lastSeen)
          } catch {
            // Association is best-effort positioning help, never fatal.
          }
        }
      }
      const observers = await client.collectObserverDirectory({
        iatas: iatas.length ? iatas.join(',') : undefined,
      })
      if (stopping) return
      upsertObserverDirectory(
        observers.map((o): ObserverDirectoryRow => ({
          uuid: o.id,
          name: (o.displayName || '').slice(0, 80),
          region: (o.iata ?? '').slice(0, 16),
          status: o.status === 'online' ? 'online' : o.status === 'offline' ? 'offline' : 'unknown',
        })),
      )
      onChange()
    } catch (e) {
      noteRejected(classifyError(e))
      console.error('Beacon bootstrap failed, will retry on poll')
    }
  }

  async function ingestDetails(summaries: BeaconPacketSummary[]) {
    // Adverts first: they attribute senders and discover nodes.
    const ordered = [...summaries].sort(
      (a, b) => (b.payloadType === 4 ? 1 : 0) - (a.payloadType === 4 ? 1 : 0),
    )
    for (const s of ordered) {
      if (stopping) return
      const detail = await client.getPacketDetail(s.packetHash)
      if (stopping) return
      if (detail.packetHash.toLowerCase() === s.packetHash.toLowerCase())
        packetMetadata.detail(detail, lookupName, resolveNodeUuid)
      const route = s.routeType === 2 || s.routeType === 3 ? 'D' : 'F'
      const rows: ObservationRow[] = []
      for (const o of detail.observations) {
        if (iatas.length && (!o.iata || !iatas.includes(o.iata.toUpperCase()))) continue
        let key = observerKeys.get(o.observerId) ?? resolveObserverKey(o.observerId)
        if (!key) {
          const d = await client.getObserver(o.observerId)
          if (stopping) return
          key = d.publicKey.toLowerCase()
          observerKeys.set(o.observerId, key)
          upsertObservers([observerRow(d)])
        }
        const row = adaptDetailObservation(
          s.packetHash,
          s.payloadType,
          route,
          detail.originPubkey ?? null,
          key,
          o,
        )
        if (row) rows.push(row)
        else noteRejected('path-hash')
      }
      if (rows.length) {
        insertObservations(rows)
        for (const row of rows)
          if (row.kind === 5) packetMetadata.observeGroup(row.packetHash, row.time)
        upsertPackets([
          packetRow(
            s,
            rows.map((r) => r.observerId),
          ),
        ])
      }
    }
    onChange()
  }

  async function poll() {
    if (stopping || polling || Date.now() < notBefore) return
    polling = true
    const since = Math.max(
      Date.now() - config.RETENTION_DAYS * 86400000,
      (lastPollAt ?? Date.now() - 600000) - 30000,
    )
    try {
      const until = Math.min(Date.now(), since + 15 * 60000)
      let cursor: string | undefined
      do {
        const res = await client.listPackets({
          iatas: iatas.length ? iatas.join(',') : undefined,
          since,
          until,
          limit: 100,
          pageCursor: cursor,
        })
        upsertPackets(res.items.map((p) => packetRow(p)))
        await ingestDetails(res.items.filter((p) => p.lastHeardAt >= since))
        if (res.hasMore && (!res.nextPageCursor || res.nextPageCursor === cursor)) {
          throw new Error('Beacon pagination did not advance')
        }
        cursor = res.hasMore ? (res.nextPageCursor ?? undefined) : undefined
      } while (cursor && !stopping)
      if (!stopping) {
        savePollWatermark(checkpointKey, until)
        lastPollAt = until
      }
    } catch (e) {
      if (e instanceof BeaconHttpError && e.status === 429) {
        notBefore = Date.now() + (e.retryAfterSec ?? 5) * 1000
      }
      noteRejected(classifyError(e))
      console.error('Beacon poll failed')
    } finally {
      polling = false
    }
  }

  async function refreshNodes() {
    if (stopping) return
    try {
      const nodes = await client.collectNodes({
        iatas: iatas.length ? iatas.join(',') : undefined,
        neighbors: true,
      })
      if (stopping) return
      upsertNodes(nodes.map(nodeRow))
      updateNeighborInventory(nodes)
      for (const n of nodes) {
        if (n.observerId) {
          try {
            setObserverNode(n.observerId, n.publicKey.toLowerCase(), n.lastSeen)
          } catch {
            // Association is best-effort positioning help, never fatal.
          }
        }
      }
      onChange()
    } catch (e) {
      noteRejected(classifyError(e))
    }
  }

  async function refreshObservers() {
    if (stopping) return
    try {
      const observers = await client.collectObserverDirectory({
        iatas: iatas.length ? iatas.join(',') : undefined,
      })
      if (stopping) return
      upsertObserverDirectory(
        observers.map((o): ObserverDirectoryRow => ({
          uuid: o.id,
          name: (o.displayName || '').slice(0, 80),
          region: (o.iata ?? '').slice(0, 16),
          status: o.status === 'online' ? 'online' : o.status === 'offline' ? 'offline' : 'unknown',
        })),
      )
      onChange()
    } catch (e) {
      noteRejected(classifyError(e))
    }
  }

  const stream = startBeaconStream(config.BEACON_URL, iatas, {
    onPacketObservation: (e) => handleWsObservation(e),
    onObserverStatus: (s) => {
      const key = observerKeys.get(s.observerId) ?? resolveObserverKey(s.observerId)
      if (!key) {
        void ensureObserverKey(s.observerId).then((k) => {
          if (k) {
            upsertObservers([
              {
                uuid: s.observerId,
                publicKey: k,
                name: (s.displayName || '').slice(0, 80) || k.slice(0, 8),
                region: (s.iata ?? '').slice(0, 16),
                lastSeen: s.lastStatusAt ?? Date.now(),
                status: s.online ? 'online' : 'offline',
                firmware: null,
              },
            ])
            onChange()
          }
        })
        return
      }
      upsertObservers([
        {
          uuid: s.observerId,
          publicKey: key,
          name: (s.displayName || '').slice(0, 80) || key.slice(0, 8),
          region: (s.iata ?? '').slice(0, 16),
          lastSeen: s.lastStatusAt ?? Date.now(),
          status: s.online ? 'online' : 'offline',
          firmware: null,
        },
      ])
      onChange()
    },
    onNodeUpdate: (u) => {
      const row = adaptNodeUpdate(u)
      if (row) {
        upsertNodes([row])
        if (u.observerId && row.id) {
          try {
            setObserverNode(u.observerId, row.id, row.lastSeen)
          } catch {
            // Best-effort positioning help.
          }
        }
        onChange()
      }
    },
    onStateChange: () => {
      onChange()
    },
  })

  const flushTimer = setInterval(flush, FLUSH_INTERVAL_MS)
  const metadataTimer = setInterval(() => {
    if (Date.now() >= publicNotBefore && packetMetadata.hasRecentGroups())
      void enrichPublicMessages()
    else void enrichMetadata()
  }, 1000)
  const highlightTimer = setInterval(() => {
    const highlightIatas = iatas.length ? iatas : regionCatalog().items.map((item) => item.iata)
    if (stopping || polling || enriching || !highlightIatas.length) return
    enriching = true
    void highlightProvider
      .step(
        client,
        highlightIatas.join(','),
        (packet, detail) => {
          const rows = []
          for (const observation of detail.observations.slice(0, MAX_DETAIL_ROWS)) {
            if (!observation.iata || !highlightIatas.includes(observation.iata.toUpperCase()))
              continue
            const key =
              observerKeys.get(observation.observerId) ?? resolveObserverKey(observation.observerId)
            if (!key) continue
            const row = adaptDetailObservation(
              packet.packetHash,
              packet.payloadType,
              packet.routeType === 2 || packet.routeType === 3 ? 'D' : 'F',
              detail.originPubkey ?? null,
              key,
              observation,
            )
            if (row)
              rows.push({
                ...row,
                id: observation.id,
                resolvedConfidence: row.resolvedConfidence ?? null,
                resolvedPath: row.resolvedPath ?? null,
              })
            else
              rows.push({
                id: observation.id,
                packetHash: packet.packetHash,
                time: observation.heardAt,
                iata: observation.iata,
                observerId: key,
                kind: packet.payloadType,
                resolvedConfidence: observation.resolvedSource?.confidence ?? null,
                hops: -1,
                hashSize: 0,
                senderId: null,
                resolvedPath: null,
              })
          }
          return rows
        },
        resolveNodeUuid,
        resolveObserverKey,
      )
      .then((changed) => {
        if (changed && !stopping) onChange()
      })
      .finally(() => {
        enriching = false
      })
  }, 5000)
  const pollTimer = setInterval(
    () => void poll(),
    overrides?.pollIntervalMs ?? config.BEACON_POLL_INTERVAL_MS,
  )
  const nodeTimer = setInterval(() => void refreshNodes(), 10 * 60000)
  const observerTimer = setInterval(() => void refreshObservers(), 5 * 60000)
  const regionTimer = overrides?.allRegions
    ? setInterval(() => void refreshRegions(), 10 * 60000)
    : undefined

  const neighborTimer = setInterval(() => void refreshNeighbors(), 2 * 60000)
  const nodeDetailTimer = setInterval(() => void refreshNodeDetails(), 2 * 60000)
  void boot().then(() => {
    void poll()
    void refreshNeighbors()
    void refreshNodeDetails()
  })

  async function stop() {
    stopping = true
    clearInterval(flushTimer)
    clearInterval(metadataTimer)
    clearInterval(highlightTimer)
    highlightProvider.clear()
    detailQueue.clear()
    detailSeen.clear()
    clearInterval(pollTimer)
    clearInterval(nodeTimer)
    clearInterval(observerTimer)
    clearInterval(regionTimer)
    clearInterval(neighborTimer)
    clearInterval(nodeDetailTimer)
    flush()
    await stream.stop()
  }

  return {
    state: () => (config.BEACON_URL ? stream.state() : 'unconfigured'),
    details: (): BeaconDetails => ({
      connection: config.BEACON_URL ? stream.details().connection : 'unconfigured',
      subscribed: stream.details().subscribed,
      reconnectAttempt: stream.details().reconnectAttempt,
      lastEventAt: stream.details().lastEventAt,
      lastPollAt,
      diagnostics: readDiagnostics(),
    }),
    ensureBorders,
    stop,
  }
}

export type BeaconSync = ReturnType<typeof startBeaconSync>
