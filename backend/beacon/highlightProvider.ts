import type {DirectorSubject, PacketHighlight} from '../../src/shared/types'
import type {BeaconPacketSummary, BeaconPacketDetail} from './types'
import type {BeaconClient} from './client'
import type {HistoricalObservation} from '../packetHighlights'

const SIX_HOURS = 6 * 60 * 60 * 1000
const REFRESH_MS = 10 * 60 * 1000
const CACHE_MS = 30 * 60 * 1000
const MAX_DETAILS = 12
export const MAX_DETAIL_ROWS = 512

export type HighlightRow = HistoricalObservation & {
  iata?: string | null
  hops: number
  hashSize: number
  senderId: string | null
  resolvedPath: string | null
}

type Batch = {at: number; rows: HighlightRow[]; subjects: DirectorSubject[]}
type Work = Batch & {
  stage: number
  packets: BeaconPacketSummary[]
  candidates: BeaconPacketSummary[]
}

/** Alternate high-hop and high-reception candidates, with four independent
 * six-hour slices. Counts only nominate packets; detail establishes evidence. */
export function chooseHighlightCandidates(packets: BeaconPacketSummary[]) {
  const unique = [...new Map(packets.map((packet) => [packet.packetHash, packet])).values()]
  const stable = (a: BeaconPacketSummary, b: BeaconPacketSummary) =>
    b.lastHeardAt - a.lastHeardAt || a.packetHash.localeCompare(b.packetHash)
  const hops = [...unique].sort(
    (a, b) =>
      (b.latestObserver?.pathLength?.hopCount ?? 0) -
        (a.latestObserver?.pathLength?.hopCount ?? 0) || stable(a, b),
  )
  const receptions = [...unique].sort(
    (a, b) => b.observationCount - a.observationCount || stable(a, b),
  )
  const chosen = new Map<string, BeaconPacketSummary>()
  for (let i = 0; i < unique.length && chosen.size < MAX_DETAILS; i++) {
    for (const packet of [hops[i], receptions[i]]) {
      if (chosen.size < MAX_DETAILS && packet) chosen.set(packet.packetHash, packet)
    }
  }
  return [...chosen.values()]
}

export function preferBeaconHighlights(primary: PacketHighlight[], fallback: PacketHighlight[]) {
  return (['distance', 'observers'] as const).flatMap<PacketHighlight>((kind) => {
    const upstream = primary.find((item) => item.kind === kind)
    const local = fallback.find((item) => item.kind === kind)
    return upstream
      ? [{...upstream, source: 'beacon' as const}]
      : local
        ? [{...local, source: 'sqlite' as const}]
        : []
  })
}

/** One upstream request per step, on the shared authenticated client. The
 * sync scheduler only invokes this when its live/poll work is idle. No
 * request originates from a snapshot read or a browser. */
export class HighlightProvider {
  private work: Work | undefined
  private cache: Batch | undefined
  private busy = false
  private nextAt = 0
  private generation = 0

  get(now: number) {
    return this.cache && now - this.cache.at <= CACHE_MS ? this.cache : undefined
  }

  clear() {
    this.generation++
    this.work = undefined
    this.cache = undefined
    this.nextAt = 0
  }

  async step(
    client: Pick<
      BeaconClient,
      'listTopNodes' | 'listTopObservers' | 'listPackets' | 'getPacketDetail'
    >,
    iatas: string,
    adapt: (packet: BeaconPacketSummary, detail: BeaconPacketDetail) => HighlightRow[],
    nodeKey: (uuid: string) => string | null,
    observerKey: (uuid: string) => string | null,
    now = Date.now(),
  ) {
    if (!iatas || this.busy || now < this.nextAt) return false
    this.busy = true
    const generation = this.generation
    const work = (this.work ??= {
      at: now,
      stage: 0,
      rows: [],
      subjects: [],
      packets: [],
      candidates: [],
    })
    try {
      if (work.stage === 0) {
        const res = await client.listTopNodes(iatas, work.at - 4 * SIX_HOURS)
        for (const row of res.items) {
          const key = row.publicKey?.toLowerCase() || (row.nodeId ? nodeKey(row.nodeId) : null)
          if (key && /^[0-9a-f]{64}$/.test(key))
            work.subjects.push({nodeId: key, kind: 'node', observations: row.observationCount})
        }
      } else if (work.stage === 1) {
        const res = await client.listTopObservers(iatas, work.at - 4 * SIX_HOURS)
        for (const row of res.items) {
          const key = observerKey(row.observerId)
          if (key)
            work.subjects.push({nodeId: key, kind: 'observer', observations: row.observationCount})
        }
      } else if (work.stage < 6) {
        const until = work.at - (work.stage - 2) * SIX_HOURS
        const res = await client.listPackets({iatas, since: until - SIX_HOURS, until, limit: 50})
        work.packets.push(...res.items.slice(0, 50))
        if (work.stage === 5) work.candidates = chooseHighlightCandidates(work.packets)
      } else {
        const packet = work.candidates[work.stage - 6]
        if (packet) {
          const detail = await client.getPacketDetail(packet.packetHash)
          if (detail.packetHash.toLowerCase() === packet.packetHash.toLowerCase())
            work.rows.push(...adapt(packet, detail).slice(0, MAX_DETAIL_ROWS))
        }
      }
      if (generation !== this.generation) return false
      work.stage++
      // A completed refresh atomically replaces the previous cache.
      if (work.stage >= 6 + work.candidates.length && work.stage >= 6) {
        this.cache = {at: work.at, rows: work.rows, subjects: work.subjects.slice(0, 40)}
        this.work = undefined
        this.nextAt = now + REFRESH_MS
        return true
      }
      this.nextAt = now + 3000
      return false
    } catch (error) {
      if (generation !== this.generation) return false
      // Unsupported statistics endpoints must not disable packet history.
      // Shared client already enforces Retry-After; retry failed stages later.
      const status = (error as {status?: number}).status
      if (status === 404 || status === 400 || status === 403) {
        work.stage++
        if (work.stage === 6) work.candidates = chooseHighlightCandidates(work.packets)
        if (work.stage >= 6 + work.candidates.length && work.stage >= 6) {
          this.cache = {at: work.at, rows: work.rows, subjects: work.subjects.slice(0, 40)}
          this.work = undefined
          this.nextAt = now + REFRESH_MS
          return true
        }
        this.nextAt = now + 3000
      } else {
        this.work = undefined
        this.nextAt = now + REFRESH_MS
      }
      return false
    } finally {
      this.busy = false
    }
  }
}
export const highlightProvider = new HighlightProvider()
