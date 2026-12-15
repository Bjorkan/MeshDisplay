import type {PacketIdentity, PacketMetadata} from '../../src/shared/types'
import {combinePacketMetadata, packetReference} from '../../src/shared/packetMetadata'
import type {
  BeaconChannel,
  BeaconChannelMessage,
  BeaconPacketDetail,
  BeaconPacketObservation,
} from './types'

const FULL_KEY = /^[0-9a-f]{64}$/i
const TTL = 90000
const MAX_ENTRIES = 512
type Resolved = BeaconPacketObservation['observation']['resolvedSource']
type Lookup = (id: string) => string | undefined
type Resolve = (uuid: string) => string | null

function cleanName(value: string | null | undefined) {
  return (
    value
      ?.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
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

/** The explicitly configured canonical Public channel, not a short hash lookup. */
export function approvedPublicChannel(channel: BeaconChannel, configuredId: number) {
  return (
    configuredId > 0 &&
    channel.id === configuredId &&
    channel.name === 'Public' &&
    channel.keyKnown &&
    !channel.isHashtag &&
    channel.channelHash.toLowerCase() === '11'
  )
}

/** Short-lived metadata only; never persist message bodies or keys. */
export class PacketMetadataCache {
  private entries = new Map<string, PacketMetadata>()
  private groups = new Map<string, {hash: string; heardAt: number}>()

  get(ref: string | undefined, now = Date.now()) {
    if (!ref) return undefined
    const entry = this.entries.get(ref)
    if (entry && now - entry.updatedAt <= TTL) return entry
    this.entries.delete(ref)
    this.groups.delete(ref)
    return undefined
  }

  private put(ref: string | undefined, metadata: PacketMetadata) {
    if (!ref) return
    const merged = combinePacketMetadata(this.get(ref, metadata.updatedAt), metadata)
    this.entries.delete(ref)
    this.entries.set(ref, merged)
    for (const [key, entry] of this.entries) {
      if (metadata.updatedAt - entry.updatedAt <= TTL) continue
      this.entries.delete(key)
      this.groups.delete(key)
    }
    while (this.entries.size > MAX_ENTRIES) {
      const key = this.entries.keys().next().value!
      this.entries.delete(key)
      this.groups.delete(key)
    }
  }

  observe(event: BeaconPacketObservation, lookup: Lookup, resolve: Resolve, now = Date.now()) {
    const ref = packetReference(event.packetHash, event.observation.heardAt)
    this.put(
      ref,
      evidence(
        event.packet.originPubkey,
        event.observation.resolvedSource,
        event.observation.resolvedDestination,
        lookup,
        resolve,
        now,
      ),
    )
    if (event.packet.payloadType === 5)
      this.observeGroup(event.packetHash, event.observation.heardAt, now)
  }

  observeGroup(hash: string, heardAt: number, now = Date.now()) {
    const ref = packetReference(hash, heardAt)
    if (!ref || now - heardAt < 0 || now - heardAt >= 60000) return
    if (!this.get(ref, now)) this.put(ref, {updatedAt: now})
    this.groups.set(ref, {
      hash: hash.toLowerCase(),
      heardAt: Math.min(this.groups.get(ref)?.heardAt ?? Infinity, heardAt),
    })
  }

  hasRecentGroups(now = Date.now()) {
    return [...this.groups.values()].some((group) => Math.abs(now - group.heardAt) <= 60000)
  }

  /** Called only with the channel-ID-specific endpoint response, never a
   * hash search or arbitrary decrypted payload. Require a unique recent
   * observed group-text occurrence and reject stale/ambiguous matches. */
  publicMessages(
    channel: BeaconChannel,
    configuredId: number,
    messages: BeaconChannelMessage[],
    now = Date.now(),
  ) {
    if (!approvedPublicChannel(channel, configuredId)) return false
    let changed = false
    for (const message of messages) {
      if (
        message.channelHash.toLowerCase() !== channel.channelHash.toLowerCase() ||
        !message.content
      )
        continue
      const matches = [...this.groups].filter(
        ([, group]) =>
          group.hash === message.packetHash.toLowerCase() &&
          Math.abs(now - group.heardAt) < 60000 &&
          Math.abs(message.sentAt - group.heardAt) <= 15000,
      )
      if (matches.length !== 1) continue
      const [ref] = matches[0]
      const preview = message.content
        .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
        .trim()
        .slice(0, 120)
      if (!preview) continue
      const old = this.get(ref, now)
      const next = {channel: 'Public' as const, sender: cleanName(message.senderName), preview}
      if (
        old?.publicMessage === null ||
        (old?.publicMessage?.preview === preview && old.publicMessage.sender === next.sender)
      )
        continue
      this.put(ref, {updatedAt: now, publicMessage: next})
      changed = true
    }
    return changed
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
