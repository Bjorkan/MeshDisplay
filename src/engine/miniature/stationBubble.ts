import type {Node, Snapshot} from '../../shared/types'
import {TRAFFIC_EVENT_WINDOW_MS} from '../../shared/api'
import {offsetKm} from '../../shared/geo'

const kinds: Record<string, string> = {
  repeater: 'Repeater',
  room: 'Room server',
  room_server: 'Room server',
  observer: 'Observer',
  companion: 'Companion',
}

/** Counts only geographically resolved legs in the current bounded delivery
 * window. These are observations, not the station's total RF counters. */
export function stationBubbleContent(node: Node, data: Snapshot, now: number) {
  let incoming = 0
  let outgoing = 0
  const seen = new Set<string>()
  for (const event of data.trafficEvents ?? []) {
    const age = now - event.heardAt
    if (age < 0 || age > TRAFFIC_EVENT_WINDOW_MS || seen.has(event.id)) continue
    seen.add(event.id)
    if (event.to === node.id) incoming++
    if (event.from === node.id) outgoing++
  }
  return {
    name: node.name,
    kind: kinds[node.kind] ?? 'MeshCore node',
    activity:
      incoming || outgoing
        ? 'Observed 15s: ↓ ' + incoming + '  ↑ ' + outgoing
        : 'No resolved hops in 15s',
  }
}

/** Display only the strongest available recent *measured* evidence for the
 * selected pair. No inference from distance or from an unrelated edge. */
export function neighborSignal(data: Snapshot, subject: string, neighbor: string) {
  const owners = new Map(data.nodes.map((node) => [node.id, node.assoc ?? node.id]))
  const matches = [...(data.qualityLinks ?? []), ...(data.links ?? [])].filter((link) => {
    const from = owners.get(link.from)
    const to = owners.get(link.to)
    return (from === subject && to === neighbor) || (from === neighbor && to === subject)
  })
  const best = matches
    .filter((link) => link.quality && (link.quality.snr != null || link.quality.rssi != null))
    .sort(
      (a, b) =>
        Number(b.quality?.source === 'receptions') - Number(a.quality?.source === 'receptions') ||
        (b.quality?.lastSeen ?? 0) - (a.quality?.lastSeen ?? 0),
    )[0]
  if (!best?.quality) return {strength: 'Not measured'}
  const q = best.quality
  const strength =
    q.snr == null
      ? 'SNR unknown'
      : q.snr >= 5
        ? 'Strong'
        : q.snr >= 0
          ? 'Good'
          : q.snr >= -5
            ? 'Fair'
            : q.snr >= -10
              ? 'Weak'
              : 'Very weak'
  return {
    strength,
    snr: q.snr,
    rssi: q.rssi,
    samples: q.samples,
    source: q.source,
    direction:
      q.direction === 'directed'
        ? owners.get(best.from) === subject
          ? 'To neighbor'
          : 'From neighbor'
        : 'Combined / unknown',
    lastSeen: q.lastSeen,
  }
}

function ageText(time: number, now: number) {
  if (!time || !Number.isFinite(time)) return 'Unknown'
  const seconds = Math.max(0, Math.floor((now - time) / 1000))
  return seconds < 60
    ? 'Just now'
    : seconds < 3600
      ? Math.floor(seconds / 60) + ' min ago'
      : seconds < 86400
        ? Math.floor(seconds / 3600) + ' h ago'
        : Math.floor(seconds / 86400) + ' d ago'
}

export function stationInfo(node: Node, data: Snapshot, now: number, neighborId?: string) {
  const owner = node.assoc ?? node.id
  const members = new Set([owner, node.id, ...(node.observerIds ?? [])])
  const primary = data.nodes.find((entry) => entry.id === owner) ?? node
  for (const id of primary.observerIds ?? []) members.add(id)
  const links = [...(data.qualityLinks ?? []), ...(data.links ?? [])]
  const peers = new Set<string>()
  const owners = new Map(data.nodes.map((entry) => [entry.id, entry.assoc ?? entry.id]))
  for (const link of links) {
    const from = owners.get(link.from)
    const to = owners.get(link.to)
    const other = from === owner ? to : to === owner ? from : undefined
    if (other && other !== owner) peers.add(other)
  }
  let incoming = 0
  let outgoing = 0
  const seen = new Set<string>()
  for (const event of data.trafficEvents ?? []) {
    if (
      now - event.heardAt < 0 ||
      now - event.heardAt > TRAFFIC_EVENT_WINDOW_MS ||
      seen.has(event.id)
    )
      continue
    seen.add(event.id)
    if (members.has(event.to)) incoming++
    if (members.has(event.from)) outgoing++
  }
  const observers = (data.observers ?? []).filter((entry) => members.has(entry.id))
  const details = primary.details
  const rows: [string, string][] = [
    ['Last heard', ageText(node.lastSeen, now)],
    ['Observed hops · 15s', '↓ ' + incoming + '   ↑ ' + outgoing],
    ['Mapped radio peers', String(peers.size)],
    ['MQTT observers', String(observers.length)],
  ]
  if (observers[0]?.firmware) rows.push(['Observer firmware', observers[0].firmware])
  if (details?.radio) rows.push(['Radio', details.radio])
  if (details?.minFirmwareVersion)
    rows.push(['Firmware evidence', details.minFirmwareVersion + ' minimum'])
  if (details?.supportsMultibytePaths !== undefined)
    rows.push([
      'Multibyte paths',
      details.supportsMultibytePaths ? 'Supported' : 'Not reported supported',
    ])
  const mesh: [string, string][] = []
  if (details?.meshmapper) {
    const m = details.meshmapper
    if (m.defaultScope) mesh.push(['Default scope', m.defaultScope])
    if (m.scopes?.length) mesh.push(['Scopes', m.scopes.join(' · ')])
    if (m.carpeater) mesh.push(['Type', 'Mobile repeater'])
    if (m.fetchedAt) mesh.push(['Synced', ageText(m.fetchedAt, now)])
  }
  const neighbor = neighborId && data.nodes.find((entry) => entry.id === neighborId)
  const signal = neighbor ? neighborSignal(data, owner, neighbor.id) : undefined
  const neighborRows: [string, string][] = []
  if (
    neighbor &&
    primary.lat != null &&
    primary.lon != null &&
    neighbor.lat != null &&
    neighbor.lon != null
  ) {
    const distance = offsetKm(neighbor, {lat: primary.lat, lon: primary.lon, radiusKm: 0})
    neighborRows.push([
      'Distance (approx.)',
      Math.hypot(distance.eastKm, distance.northKm).toFixed(1) + ' km',
    ])
  }
  if (signal) {
    neighborRows.push(['Link quality', signal.strength])
    if ('snr' in signal && signal.snr != null)
      neighborRows.push(['SNR', signal.snr.toFixed(1) + ' dB'])
    if ('rssi' in signal && signal.rssi != null)
      neighborRows.push(['RSSI', signal.rssi.toFixed(0) + ' dBm'])
    if (signal.direction) neighborRows.push(['Direction', signal.direction])
    if (signal.source && signal.source !== 'unknown')
      neighborRows.push([
        'Evidence',
        signal.source === 'receptions' ? 'Observed receptions' : 'Neighbor report',
      ])
    if (signal.lastSeen) neighborRows.push(['Measured', ageText(signal.lastSeen, now)])
    if (signal.samples) neighborRows.push(['Samples', String(signal.samples)])
  }
  return {
    name: node.name,
    kind: kinds[node.kind] ?? 'MeshCore node',
    rows,
    mesh,
    neighbor: neighbor ? {name: neighbor.name, rows: neighborRows} : undefined,
  }
}
