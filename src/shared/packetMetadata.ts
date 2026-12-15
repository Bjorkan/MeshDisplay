import type {PacketIdentity, PacketMetadata, TrafficEvent} from './types'

export function packetReference(hash: string | null, heardAt: number) {
  return hash && /^[0-9a-f]{16}$/i.test(hash)
    ? hash.toLowerCase() + '@' + Math.floor(heardAt / 30000)
    : undefined
}

export function newerPacketMetadata(
  old: PacketMetadata | undefined,
  next: PacketMetadata | undefined,
) {
  return next && (!old || next.updatedAt >= old.updatedAt) ? next : old
}

function mergeIdentity(
  old: PacketIdentity | null | undefined,
  next: PacketIdentity | null | undefined,
) {
  if (old === null || next === null) return null
  if (!old || !next) return old ?? next
  if (old.id !== next.id) return null
  return {
    id: old.id,
    name: next.name ?? old.name,
    evidence:
      old.evidence === 'origin' || next.evidence === 'origin'
        ? ('origin' as const)
        : ('resolved' as const),
  }
}

export function combinePacketMetadata(
  old: PacketMetadata | undefined,
  next: PacketMetadata,
): PacketMetadata {
  return {
    updatedAt: Math.max(old?.updatedAt ?? 0, next.updatedAt),
    sender: mergeIdentity(old?.sender, next.sender),
    recipient: mergeIdentity(old?.recipient, next.recipient),
    publicMessage: mergePublicMessage(old?.publicMessage, next.publicMessage),
  }
}

function mergePublicMessage(
  old: PacketMetadata['publicMessage'],
  next: PacketMetadata['publicMessage'],
) {
  if (old === null || next === null) return null
  if (!old || !next) return old ?? next
  return old.preview === next.preview && old.sender === next.sender ? old : null
}

const names = [
  'Request',
  'Response',
  'Direct message',
  'ACK',
  'Advert',
  'Group message',
  'Group data',
  'Anonymous request',
  'Path',
  'Trace',
  'Multipart',
  'Control',
]

export function packetLabel(event: TrafficEvent, lookup: (id: string) => string | undefined) {
  const name = (identity: PacketIdentity | null | undefined) =>
    identity ? (identity.name ?? lookup(identity.id)) : undefined
  const sender = name(event.metadata?.sender)
  const recipient = name(event.metadata?.recipient)
  if (event.payloadType === 5 && event.metadata?.publicMessage) {
    const claimed = event.metadata.publicMessage.sender
    return claimed ? '#Public · ' + claimed : '#Public'
  }
  if (event.payloadType === 4 && sender) return sender
  if (sender && recipient) return sender + ' → ' + recipient
  if (recipient) return 'To ' + recipient
  if (sender) return 'From ' + sender
  return event.payloadType === 15 ? 'Custom' : (names[event.payloadType ?? -1] ?? 'Packet')
}
