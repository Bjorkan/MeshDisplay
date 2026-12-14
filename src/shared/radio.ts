import type {Link, Reception} from './types'

/** One source-to-observer relationship justified by a stored observation. */
export function receptionRelation(r: Reception, mapped: ReadonlySet<string>): Link | null {
  if (
    !r.senderId ||
    r.senderId === r.observerId ||
    !mapped.has(r.senderId) ||
    !mapped.has(r.observerId)
  )
    return null
  return {
    id: String(r.id),
    from: r.senderId,
    to: r.observerId,
    time: r.time,
    confidence:
      r.kind === 4 && r.hopsKnown !== false && r.hops === 0 && !r.lastHop
        ? 'direct-advert'
        : 'inferred',
  }
}

export type RelationshipEvidence =
  | (Link & {
      source: 'reception'
      confidence: 'inferred' | 'direct-advert'
    })
  | (Link & {source: 'neighbor-list'; confidence: 'neighbor-report'})

export function relationshipEvidence(link: Link): RelationshipEvidence {
  return link.confidence === 'neighbor-report'
    ? {...link, confidence: link.confidence, source: 'neighbor-list'}
    : {...link, confidence: link.confidence, source: 'reception'}
}

/** Both visual forms have a single receiver, an observation ID and a fixed expiration. */
type LiveReception = {
  receptionId: number
  packetHash: string | null
  observerId: string
  heardAt: number
  expiresAt: number
}
export type LiveVisualEvent =
  | (LiveReception & {kind: 'observer-pulse'})
  | (LiveReception & {kind: 'link-marker'; senderId: string})

export function liveVisualEvent(r: Reception, now: number): LiveVisualEvent | null {
  if (r.live !== true || r.time > now) return null
  const sender = r.senderId === r.observerId ? null : r.senderId
  const expiresAt = r.time + (sender ? 3500 : 2000)
  if (now >= expiresAt) return null
  const base = {
    receptionId: r.id,
    packetHash: r.packetHash,
    observerId: r.observerId,
    heardAt: r.time,
    expiresAt,
  }
  if (sender) return {...base, kind: 'link-marker', senderId: sender}
  return {...base, kind: 'observer-pulse'}
}

export function eventProgress(event: LiveVisualEvent, now: number): number | null {
  if (now < event.heardAt || now >= event.expiresAt) return null
  return (now - event.heardAt) / (event.expiresAt - event.heardAt)
}

export function liveEvents(recent: Reception[], now: number) {
  const markers = new Map<string, Extract<LiveVisualEvent, {kind: 'link-marker'}>>()
  const pulses: Extract<LiveVisualEvent, {kind: 'observer-pulse'}>[] = []
  for (const reception of recent) {
    const event = liveVisualEvent(reception, now)
    if (event?.kind === 'link-marker') markers.set(String(event.receptionId), event)
    if (event?.kind === 'observer-pulse') pulses.push(event)
  }
  return {markers, pulses}
}

/** An arc can only animate its own observation and direction. */
export function markerFor(
  link: RelationshipEvidence,
  markers: ReturnType<typeof liveEvents>['markers'],
) {
  if (link.source !== 'reception') return
  const event = markers.get(link.id)
  if (event?.heardAt === link.time && event.senderId === link.from && event.observerId === link.to)
    return event
}
