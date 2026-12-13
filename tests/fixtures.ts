/**
 * Deterministic offline fixtures for the MeshCore MQTT pipeline.
 *
 * These builders produce byte-real protocol cases (signed Ed25519 adverts,
 * flood/direct frames, status and neighbor envelopes) WITHOUT any personal
 * data: every key is derived from a fixed synthetic seed, every name and
 * coordinate is invented for tests.
 *
 * Bun tests using these fixtures are fully offline and deterministic, and
 * stay independent of the live Meshat integration job in
 * scripts/live-mqtt-check.ts (run by CI against the real broker). A broker
 * outage must fail only the live job, never these tests.
 */
import {createPrivateKey, createPublicKey, sign} from 'node:crypto'

const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

export type Keypair = {
  privateKey: ReturnType<typeof createPrivateKey>
  id: string
}

/** Deterministic Ed25519 identity from a single seed byte. */
export function keypairFromSeed(seedByte: number): Keypair {
  const seed = Buffer.alloc(32, seedByte)
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  })
  const publicKey = createPublicKey(privateKey)
  const id = Buffer.from(publicKey.export({format: 'der', type: 'spki'}).subarray(-32))
  return {privateKey, id: id.toString('hex')}
}

/** Find `count` keypairs whose ids share the given 2-hex-char prefix. */
export function keypairsWithPrefix(prefix: string, startSeed = 1, count = 1): Keypair[] {
  const found: Keypair[] = []
  for (let seed = startSeed; seed < 256 && found.length < count; seed++) {
    const kp = keypairFromSeed(seed)
    if (kp.id.startsWith(prefix.toLowerCase())) found.push(kp)
  }
  if (found.length < count)
    throw new Error(`No deterministic keypair with prefix ${prefix} (found ${found.length})`)
  return found
}

/** Find a keypair whose id prefix avoids every prefix in `taken`. */
export function keypairWithFreshPrefix(taken: string[], startSeed = 1): Keypair {
  for (let seed = startSeed; seed < 256; seed++) {
    const kp = keypairFromSeed(seed)
    if (taken.every((p) => !kp.id.startsWith(p))) return kp
  }
  throw new Error('No deterministic keypair with a fresh prefix')
}

export type AdvertOpts = {
  keypair: Keypair
  advertTs: number
  kind: 'companion' | 'repeater' | 'room' | 'sensor'
  lat: number
  lon: number
  name: string
}

const KIND_NIBBLE = {companion: 1, repeater: 2, room: 3, sensor: 4} as const

/** Build a signed advert payload (hex), GPS + name flags set. */
export function signedAdvertHex(o: AdvertOpts): string {
  const id = Buffer.from(o.keypair.id, 'hex')
  const ts = Buffer.alloc(4)
  ts.writeUInt32LE(o.advertTs)
  const nameBytes = Buffer.from(o.name, 'utf8')
  const app = Buffer.alloc(1 + 8 + nameBytes.length)
  app[0] = KIND_NIBBLE[o.kind] | 0x10 | 0x80
  app.writeInt32LE(Math.round(o.lat * 1e6), 1)
  app.writeInt32LE(Math.round(o.lon * 1e6), 5)
  nameBytes.copy(app, 9)
  const sig = sign(null, Buffer.concat([id, ts, app]), o.keypair.privateKey)
  return Buffer.concat([id, ts, sig, app]).toString('hex')
}

/** Flood-route frame (routing 0): 4 opaque bytes, 1-byte path entries, payload. */
export function floodFrameHex(kind: number, pathBytesHex: string[], payloadHex: string): string {
  const header = ((kind << 2) & 0xff).toString(16).padStart(2, '0')
  const meta = pathBytesHex.length.toString(16).padStart(2, '0')
  return header + '00000000' + meta + pathBytesHex.join('') + payloadHex
}

/** Direct-route 0-hop frame (routing 2, no path entries). */
export function directFrameHex(kind: number, payloadHex: string): string {
  const header = (2 | (kind << 2)).toString(16).padStart(2, '0')
  return header + '00' + payloadHex
}

export function topicFor(id: string, type: 'packets' | 'status' | 'neighbors'): string {
  return `meshcore/TST/${id}/${type}`
}

export function packetEnvelope(o: {
  originId: string
  origin: string
  raw: string
  at?: number
  hash?: string
  snr?: number | string
  rssi?: number | string
}): Record<string, unknown> {
  return {
    origin_id: o.originId,
    origin: o.origin,
    type: 'PACKET',
    direction: 'rx',
    raw: o.raw,
    ...(o.at === undefined ? {} : {timestamp: new Date(o.at).toISOString()}),
    ...(o.hash ? {hash: o.hash} : {}),
    ...(o.snr !== undefined ? {SNR: o.snr} : {}),
    ...(o.rssi !== undefined ? {RSSI: o.rssi} : {}),
  }
}

export function statusEnvelope(o: {
  originId: string
  origin: string
  status: 'online' | 'offline'
  at?: number
}): Record<string, unknown> {
  return {
    origin_id: o.originId,
    origin: o.origin,
    status: o.status,
    firmware_version: '9.9-test',
    stats: {battery_mv: 4100},
    ...(o.at === undefined ? {} : {timestamp: new Date(o.at).toISOString()}),
  }
}

export function neighborsEnvelope(o: {
  originId: string
  origin: string
  at: number
  neighbors: {pubkey: string; heardSecsAgo: number | null; snr?: number}[]
  truncated?: boolean
}): Record<string, unknown> {
  return {
    origin_id: o.originId,
    origin: o.origin,
    timestamp: new Date(o.at).toISOString(),
    truncated: o.truncated ?? false,
    neighbors: o.neighbors.map((n) => ({
      pubkey: n.pubkey,
      heard_secs_ago: n.heardSecsAgo,
      ...(n.snr === undefined ? {} : {snr: n.snr}),
    })),
  }
}

export const jsonBytes = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v))
