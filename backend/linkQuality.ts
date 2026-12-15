import type {Link, LinkQuality, Reception} from '../src/shared/types'
import {QUALITY_WINDOW_MS} from '../src/shared/linkQuality'

export type SignalRow = Reception & {hashSize: number; resolvedPath: string | null}
export type NeighborRow = {observerId: string; peerId: string; time: number; snr: number | null}
type Aggregate = {
  from: string
  to: string
  snrSum: number
  samples: number
  rssiSum: number
  rssiSamples: number
  lastSeen: number
}
export const directedKey = (from: string, to: string) => from + '>' + to
const pairKey = (a: string, b: string) => (a < b ? directedKey(a, b) : directedKey(b, a))
const fullKey = /^[0-9a-f]{64}$/i

/** An observer measures only its own RF reception, never earlier relay legs.
 * Trace payloads have special path semantics and are excluded here. */
export function measuredSender(
  row: SignalRow,
  resolve: (uuid: string) => string | undefined,
): string | null {
  if (row.kind === 9) return null
  if (row.hops === 0)
    return row.senderId && fullKey.test(row.senderId) ? row.senderId.toLowerCase() : null
  if (![2, 3].includes(row.hashSize) || !row.resolvedPath) return null
  try {
    const path: unknown = JSON.parse(row.resolvedPath)
    if (!Array.isArray(path) || path.length !== row.hops || path.length > 24) return null
    const last: unknown = path[path.length - 1]
    if (!Array.isArray(last) || last[0] !== 'high' || typeof last[1] !== 'string') return null
    return resolve(last[1]) ?? null
  } catch {
    return null
  }
}

function add(a: Aggregate, b: Aggregate) {
  a.snrSum += b.snrSum
  a.samples += b.samples
  a.rssiSum += b.rssiSum
  a.rssiSamples += b.rssiSamples
  a.lastSeen = Math.max(a.lastSeen, b.lastSeen)
}
const round = (n: number) => Math.round(n * 10) / 10

function quality(a: Aggregate, direction: LinkQuality['direction']): LinkQuality {
  return {
    snr: a.samples ? round(a.snrSum / a.samples) : null,
    rssi: a.rssiSamples ? round(a.rssiSum / a.rssiSamples) : null,
    samples: a.samples,
    lastSeen: a.lastSeen,
    source: 'receptions',
    direction,
  }
}

export function aggregateSignals(
  rows: SignalRow[],
  resolve: (uuid: string) => string | undefined,
  ids: Set<string>,
  now: number,
) {
  const result = new Map<string, Aggregate>()
  for (const row of rows) {
    if (row.time < now - QUALITY_WINDOW_MS || row.time > now) continue
    const from = measuredSender(row, resolve)
    const to = row.observerId
    if (!from || from === to || !ids.has(from) || !ids.has(to)) continue
    const snr = row.snr
    if (snr == null || !Number.isFinite(snr)) continue
    const rssi = row.rssi
    const validRssi = rssi != null && Number.isFinite(rssi)
    const key = directedKey(from, to)
    const sample = {
      from,
      to,
      snrSum: snr,
      samples: 1,
      rssiSum: validRssi ? rssi : 0,
      rssiSamples: validRssi ? 1 : 0,
      lastSeen: row.time,
    }
    const previous = result.get(key)
    if (previous) add(previous, sample)
    else result.set(key, sample)
  }
  return result
}

/** Neighbor SNR is the last available reported value, not an independent
 * sample on each poll. The upstream table mixes edge orientations and does
 * not timestamp the signal separately. Use it only as unordered fallback. */
export function decorateLinks(
  traffic: Link[],
  signals: Map<string, Aggregate>,
  neighbors: NeighborRow[],
  ids: Set<string>,
  now: number,
): {links: Link[]; qualityLinks: Link[]} {
  const fallback = new Map<string, NeighborRow>()
  for (const n of neighbors) {
    if (
      n.observerId === n.peerId ||
      !ids.has(n.observerId) ||
      !ids.has(n.peerId) ||
      n.time < now - QUALITY_WINDOW_MS ||
      n.time > now ||
      n.snr == null ||
      !Number.isFinite(n.snr)
    )
      continue
    const key = pairKey(n.observerId, n.peerId)
    if ((fallback.get(key)?.time ?? 0) < n.time) fallback.set(key, n)
  }
  const neighborQuality = (n: NeighborRow): LinkQuality => ({
    snr: n.snr,
    rssi: null,
    samples: 0,
    lastSeen: n.time,
    source: 'neighbor',
    direction: 'unknown',
  })
  const unknown = (time: number): LinkQuality => ({
    snr: null,
    rssi: null,
    samples: 0,
    lastSeen: time,
    source: 'unknown',
    direction: 'unknown',
  })
  const links = traffic.map((link) => {
    const measured = signals.get(directedKey(link.from, link.to))
    const neighbor = fallback.get(pairKey(link.from, link.to))
    return {
      ...link,
      quality: measured
        ? quality(measured, 'directed')
        : neighbor
          ? neighborQuality(neighbor)
          : unknown(link.time),
    }
  })
  // Quality mode presents one edge per physical pair. Pool measured samples
  // across both directions (never across unrelated hops), and orient the
  // displayed curve by actual most recent traffic if present.
  const combined = new Map<string, Aggregate>()
  for (const sample of signals.values()) {
    const key = pairKey(sample.from, sample.to)
    const previous = combined.get(key)
    if (previous) add(previous, sample)
    else combined.set(key, {...sample})
  }
  const active = new Map<string, Link>()
  for (const link of links) {
    const key = pairKey(link.from, link.to)
    if (!active.has(key) || active.get(key)!.time < link.time) active.set(key, link)
  }
  const keys = new Set([...combined.keys(), ...fallback.keys(), ...active.keys()])
  const qualityLinks: Link[] = []
  for (const key of keys) {
    const sample = combined.get(key)
    const neighbor = fallback.get(key)
    const recent = active.get(key)
    const [a, b] = key.split('>')
    const q = sample
      ? quality(
          sample,
          signals.has(directedKey(a, b)) && signals.has(directedKey(b, a))
            ? 'combined'
            : 'directed',
        )
      : neighbor
        ? neighborQuality(neighbor)
        : unknown(recent!.time)
    // Keep the measured direction when there is no live packet to animate.
    const from = recent?.from ?? sample?.from ?? a
    const to = recent?.to ?? sample?.to ?? b
    qualityLinks.push({
      id: 'quality:' + key,
      from,
      to,
      time: q.lastSeen,
      confidence: recent?.confidence ?? 'inferred',
      quality: q,
      persistent: true,
      trafficAt: recent?.time ?? null,
      payloadType: recent?.payloadType ?? null,
    })
  }
  qualityLinks.sort(
    (a, b) =>
      Number(b.trafficAt != null) - Number(a.trafficAt != null) ||
      b.time - a.time ||
      a.id.localeCompare(b.id),
  )
  return {links, qualityLinks: qualityLinks.slice(0, 250)}
}
