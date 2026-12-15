/**
 * Bounded, secret-free pipeline diagnostics.
 *
 * Counters only: rejection reasons, queue depth, dropped reports, database
 * write latency and timestamps. Never message contents, identities beyond
 * aggregate counts, payloads or credentials. Exposed via /healthz so an
 * administrator can tell a Beacon outage from a schema regression without
 * reading logs.
 */

export const REJECTION_REASONS = [
  'http',
  'timeout',
  'too-large',
  'schema',
  'auth',
  'websocket',
  'validation',
  'path-hash',
] as const
export type RejectionReason = (typeof REJECTION_REASONS)[number]
export type DiagnosticsSnapshot = {
  accepted: number
  wsPacketObservations: number
  lastWsPacketAt: number | null
  liveLegsPublished: number
  lastLivePublishedAt: number | null
  rejected: Record<RejectionReason, number>
  queued: number
  droppedQueue: number
  /** Batches lost after repeated SQLite failures (poison protection). */
  droppedDb: number
  dbWriteMsLast: number
  dbWriteMsMax: number
  lastAcceptedAt: number | null
  startedAt: number
}

const state: DiagnosticsSnapshot = {
  accepted: 0,
  wsPacketObservations: 0,
  lastWsPacketAt: null,
  liveLegsPublished: 0,
  lastLivePublishedAt: null,
  rejected: Object.fromEntries(REJECTION_REASONS.map((r) => [r, 0])) as Record<
    RejectionReason,
    number
  >,
  queued: 0,
  droppedQueue: 0,
  droppedDb: 0,
  dbWriteMsLast: 0,
  dbWriteMsMax: 0,
  lastAcceptedAt: null,
  startedAt: Date.now(),
}

export function noteWsPacket() {
  state.wsPacketObservations++
  state.lastWsPacketAt = Date.now()
}

export function noteLivePublished(count: number, at: number) {
  state.liveLegsPublished += count
  state.lastLivePublishedAt = at
}

export function noteQueued(depth: number) {
  state.queued = depth
}

export function noteDroppedQueue(count = 1) {
  state.droppedQueue += count
}

export function noteDroppedDb(count: number) {
  state.droppedDb += count
}

export function noteRejected(reason: RejectionReason) {
  state.rejected[reason] += 1
}

export function noteFlushed(items: number, ms: number, at: number) {
  // Counts validated reports handed to SQLite in a committed transaction,
  // including fingerprint duplicates that store no new row. It is a measure
  // of pipeline throughput, not of rows inserted.
  state.accepted += items
  state.dbWriteMsLast = ms
  if (ms > state.dbWriteMsMax) state.dbWriteMsMax = ms
  if (items > 0) state.lastAcceptedAt = at
}

export function readDiagnostics(): DiagnosticsSnapshot {
  return {...state, rejected: {...state.rejected}}
}
