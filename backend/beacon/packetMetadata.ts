import type {PacketIdentity, PacketMetadata} from '../../src/shared/types'
import {combinePacketMetadata, packetReference} from '../../src/shared/packetMetadata'
import type {BeaconPacketDetail, BeaconPacketObservation} from './types'

const FULL_KEY = /^[0-9a-f]{64}$/i
const TTL = 90000
const MAX_ENTRIES = 512
type Resolved = BeaconPacketObservation['observation']['resolvedSource']
type Lookup = (id: string) => string | undefined
type Resolve = (uuid: string) => string | null

function cleanName(value: string | null | undefined) {
  return (
    value
      ?.replace(/[\x00-\x1f\x7f]/g, ' ')
      .trim()
      .slice(0, 80) || undefined
  )
}

function identity(
  id: string,
  evidence: PacketIdentity['evidence'],
  lookup: Lookup,
  fallback?: string | null,
): PacketIdentity {
  const key = id.toLowerCase()
  return {id: key, name: cleanName(lookup(key) ?? fallback), evidence}
}

function resolvedIdentity(
  resolved: Resolved,
  lookup: Lookup,
  resolve: Resolve,
): PacketIdentity | null | undefined {
  if (!resolved) return undefined
  if (resolved.confidence === 'conflict' || resolved.confidence === 'ambiguous') return null
  if (resolved.confidence !== 'high') return undefined
  if (resolved.nodes.length !== 1) return resolved.nodes.length > 1 ? null : undefined
  const node = resolved.nodes[0]
  const prefix = node.publicKey.toLowerCase()
  const id = FULL_KEY.test(prefix) ? prefix : resolve(node.id)
  if (!id || !FULL_KEY.test(id) || !/^[0-9a-f]+$/.test(prefix) || !id.startsWith(prefix))
    return undefined
  return identity(id, 'resolved', lookup, node.name)
}

function evidence(
  origin: string | null | undefined,
  source: Resolved,
  destination: Resolved,
  lookup: Lookup,
  resolve: Resolve,
  now: number,
): PacketMetadata {
  const resolved = resolvedIdentity(source, lookup, resolve)
  const direct = origin && FULL_KEY.test(origin) ? identity(origin, 'origin', lookup) : undefined
  return combinePacketMetadata(
    {updatedAt: now, sender: direct},
    {updatedAt: now, sender: resolved, recipient: resolvedIdentity(destination, lookup, resolve)},
  )
}

/** Only short-lived identity metadata; never persist message bodies or keys. */
export class PacketMetadataCache {
  private entries = new Map<string, PacketMetadata>()

  get(ref: string | undefined, now = Date.now()) {
    if (!ref) return undefined
    const entry = this.entries.get(ref)
    if (entry && now - entry.updatedAt <= TTL) return entry
    this.entries.delete(ref)
    return undefined
  }

  private put(ref: string | undefined, metadata: PacketMetadata) {
    if (!ref) return
    const merged = combinePacketMetadata(this.get(ref, metadata.updatedAt), metadata)
    this.entries.delete(ref)
    this.entries.set(ref, merged)
    for (const [key, entry] of this.entries)
      if (metadata.updatedAt - entry.updatedAt > TTL) this.entries.delete(key)
    while (this.entries.size > MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!)
  }

  observe(event: BeaconPacketObservation, lookup: Lookup, resolve: Resolve, now = Date.now()) {
    this.put(
      packetReference(event.packetHash, event.observation.heardAt),
      evidence(
        event.packet.originPubkey,
        event.observation.resolvedSource,
        event.observation.resolvedDestination,
        lookup,
        resolve,
        now,
      ),
    )
  }

  detail(detail: BeaconPacketDetail, lookup: Lookup, resolve: Resolve, now = Date.now()) {
    for (const observation of detail.observations) {
      // Only enrich the actual observed occurrence, never every reuse of a hash.
      if (Math.abs(now - observation.heardAt) > TTL) continue
      this.put(
        packetReference(detail.packetHash, observation.heardAt),
        evidence(
          detail.originPubkey,
          observation.resolvedSource,
          observation.resolvedDestination,
          lookup,
          resolve,
          now,
        ),
      )
    }
  }
}

export const packetMetadata = new PacketMetadataCache()
