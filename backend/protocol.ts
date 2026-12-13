import {createHash, createPublicKey, verify} from 'node:crypto'
import {z} from 'zod'

const keyPattern = /^[0-9a-f]{64}$/i
const hex = /^(?:[0-9a-f]{2})+$/i
export function decodeFrame(raw: string) {
  if (!hex.test(raw) || raw.length > 510) return null
  const b = Buffer.from(raw, 'hex')
  if (b.length < 2) return null
  const header = b[0]!,
    routing = header & 3,
    kind = (header >> 2) & 15
  if (header >> 6) return null
  const offset = routing === 0 || routing === 3 ? 5 : 1
  if (offset >= b.length) return null
  const meta = b[offset]!,
    size = (meta >> 6) + 1,
    hops = meta & 63,
    end = offset + 1 + size * hops
  if (size * hops > 64 || end >= b.length) return null
  const path = Array.from({length: hops}, (_, i) =>
    b.subarray(offset + 1 + i * size, offset + 1 + (i + 1) * size).toString('hex'),
  )
  return {
    kind,
    route: routing < 2 ? 'F' : 'D',
    path,
    payload: b.subarray(end),
    fingerprint: createHash('sha256').update(b).digest('hex'),
  }
}
export type Advert = {
  id: string
  name: string
  kind: string
  lat: number | null
  lon: number | null
  timestamp: number
}
export function decodeAdvert(payload: Buffer): Advert | null {
  if (payload.length < 100) return null
  const key = payload.subarray(0, 32),
    app = payload.subarray(100)
  try {
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key])
    if (
      !verify(
        null,
        Buffer.concat([payload.subarray(0, 36), app]),
        createPublicKey({key: der, format: 'der', type: 'spki'}),
        payload.subarray(36, 100),
      )
    )
      return null
  } catch {
    return null
  }
  const flags = app[0] ?? 0,
    kind =
      ({1: 'companion', 2: 'repeater', 3: 'room', 4: 'sensor'} as Record<number, string>)[
        flags & 15
      ] ?? 'unknown'
  let offset = 1,
    lat: number | null = null,
    lon: number | null = null
  if (flags & 16) {
    if (app.length < 9) return null
    lat = app.readInt32LE(1) / 1e6
    lon = app.readInt32LE(5) / 1e6
    offset += 8
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
    // A zero coordinate pair means "no fix", not a station in the Gulf of
    // Guinea. It must never become a mapped position (see ADR 0005).
    if (lat === 0 && lon === 0) {
      lat = null
      lon = null
    }
  }
  if (flags & 32) offset += 2
  if (flags & 64) offset += 2
  if (app.length && offset > app.length) return null
  const id = key.toString('hex')
  return {
    id,
    kind,
    lat,
    lon,
    timestamp: payload.readUInt32LE(32),
    name: (flags & 128 ? clean(app.subarray(offset).toString('utf8')) : '') || id.slice(0, 8),
  }
}
// Control characters are stripped from untrusted radio names, so matching them is the point.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x1f\x7f]/g
function clean(s: string) {
  return s.replace(CONTROL_CHARS, '').trim().slice(0, 80)
}
const numeric = z
  .union([z.number(), z.string().min(1)])
  .transform(Number)
  .pipe(z.number().finite())
const envelope = z.object({
  origin: z.string().optional(),
  origin_id: z.string().optional(),
  timestamp: z.string().optional(),
})
const packet = envelope.extend({
  type: z.literal('PACKET').optional(),
  direction: z.enum(['rx', 'tx']),
  raw: z.string().max(510),
  hash: z
    .string()
    .regex(/^[0-9a-f]{16}$/i)
    .optional(),
  SNR: numeric.optional(),
  RSSI: numeric.optional(),
})
const status = envelope.extend({
  status: z.string(),
  firmware_version: z.string().optional(),
  stats: z.object({battery_mv: numeric.optional()}).optional(),
})
const neighbors = envelope.extend({
  neighbors: z
    .array(
      z.object({
        pubkey: z.string().regex(keyPattern),
        snr: numeric.optional(),
        heard_secs_ago: numeric.nullable().optional(),
        status: z.string().optional(),
      }),
    )
    .max(512),
  truncated: z.boolean().optional(),
})
export const REJECTION_REASONS = [
  'oversize',
  'topic',
  'envelope',
  'origin-mismatch',
  'packet',
  'direction',
  'frame',
  'status',
  'neighbors',
  'ignored-type',
] as const
export type RejectionReason = (typeof REJECTION_REASONS)[number]

export function parseMessageDetailed(topic: string, bytes: Uint8Array) {
  if (bytes.length > 65536) return {reason: 'oversize' as const}
  const parts = topic.split('/')
  if (parts.length !== 4 || parts[0] !== 'meshcore' || !keyPattern.test(parts[2]!))
    return {reason: 'topic' as const}
  const [, region, key, type] = parts,
    id = key!.toLowerCase()
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return {reason: 'envelope' as const}
  }
  const env = envelope.safeParse(json)
  if (!env.success) return {reason: 'envelope' as const}
  if (env.data.origin_id && env.data.origin_id.toLowerCase() !== id)
    return {reason: 'origin-mismatch' as const}
  const common = {
    id,
    region: clean(region!),
    name: clean(env.data.origin ?? '') || id.slice(0, 8),
    reportedAt: env.data.timestamp ? Date.parse(env.data.timestamp) : NaN,
  }
  if (type === 'packets') {
    const p = packet.safeParse(json)
    if (!p.success) return {reason: 'packet' as const}
    if (p.data.direction !== 'rx') return {reason: 'direction' as const}
    const frame = decodeFrame(p.data.raw)
    if (!frame) return {reason: 'frame' as const}
    return {
      ...common,
      type: 'packet' as const,
      frame,
      hash: p.data.hash?.toLowerCase() ?? null,
      rssi: p.data.RSSI ?? null,
      snr: p.data.SNR ?? null,
      advert: frame.kind === 4 ? decodeAdvert(frame.payload) : null,
    }
  }
  if (type === 'status') {
    const p = status.safeParse(json)
    if (!p.success) return {reason: 'status' as const}
    return {
      ...common,
      type: 'status' as const,
      status:
        p.data.status === 'online' ? 'online' : p.data.status === 'offline' ? 'offline' : 'unknown',
      firmware: p.data.firmware_version?.slice(0, 80) ?? null,
      batteryMv: p.data.stats?.battery_mv ?? null,
    }
  }
  if (type === 'neighbors') {
    const p = neighbors.safeParse(json)
    if (!p.success) return {reason: 'neighbors' as const}
    return {
      ...common,
      type: 'neighbors' as const,
      neighbors: p.data.neighbors,
      truncated: p.data.truncated ?? false,
    }
  }
  // raw duplicates the packet feed and is intentionally ignored.
  return {reason: 'ignored-type' as const}
}

export type ParsedMessage = Exclude<
  ReturnType<typeof parseMessageDetailed>,
  {reason: RejectionReason}
>
export type ParseRejection = {reason: RejectionReason}

/** Type predicate so callers narrow without relying on `in`-operator quirks. */
export function isRejection(result: ParsedMessage | ParseRejection): result is ParseRejection {
  return 'reason' in result
}

export function parseMessage(topic: string, bytes: Uint8Array): ParsedMessage | null {
  const result = parseMessageDetailed(topic, bytes)
  return isRejection(result) ? null : result
}
