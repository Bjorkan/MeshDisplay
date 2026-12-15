import type {Link, Node, Observer, Reception, Site} from '../shared/types'
import {qualityColor} from '../shared/linkQuality'
import {offsetKm} from '../shared/geo'
import {formatDistanceKm, formatRelativeTime, roleLabel} from '../shared/format'

export type FocusData = {
  node: Node
  observer: Observer | undefined
  lastSignal: Reception | undefined
  distanceKm: number
}

/** Resolve everything the focus card needs, or null when the id is unknown. */
export function resolveFocus(
  nodes: Node[],
  observers: Observer[],
  recent: Reception[],
  selectedId: string | undefined,
  site: Site,
): FocusData | null {
  if (!selectedId) return null
  const node = nodes.find((n) => n.id === selectedId)
  if (!node) return null
  const observer = observers.find((o) => o.id === node.id)
  const lastSignal = recent.find((r) => r.observerId === node.id)
  const {eastKm, northKm} = offsetKm(node, site)
  return {node, observer, lastSignal, distanceKm: Math.hypot(eastKm, northKm)}
}

export function FocusCard({
  focus,
  now,
  onClose,
  links = [],
  nodes = [],
}: {
  focus: FocusData
  now: number
  onClose: () => void
  links?: Link[]
  nodes?: Node[]
}) {
  const {node, observer, lastSignal, distanceKm} = focus
  const peers = links.filter((link) => link.from === node.id || link.to === node.id).slice(0, 12)
  return (
    <aside className="focus-card" aria-label={`Station ${node.name}`}>
      <div className="focus-head">
        <div>
          <div className="eyebrow">{roleLabel(node.kind).toUpperCase()}</div>
          <h2>{node.name}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Clear station selection">
          ✕
        </button>
      </div>
      <dl>
        <div>
          <dt>Last heard</dt>
          <dd>{formatRelativeTime(now, node.lastSeen)}</dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>{formatDistanceKm(distanceKm)} from site centre</dd>
        </div>
        {node.lat !== null && node.lon !== null && (
          <div>
            <dt>Position</dt>
            <dd>
              {node.lat.toFixed(4)}, {node.lon.toFixed(4)}
            </dd>
          </div>
        )}
        {observer && (
          <div>
            <dt>Observer</dt>
            <dd>
              {observer.status} · {observer.presence}
            </dd>
          </div>
        )}
        {lastSignal && (
          <div>
            <dt>Last signal</dt>
            <dd>
              {lastSignal.snr === null ? 'SNR —' : `${lastSignal.snr} dB`} /{' '}
              {lastSignal.rssi === null ? 'RSSI —' : `${lastSignal.rssi} dBm`}
            </dd>
          </div>
        )}
      </dl>
      {peers.length > 0 && (
        <section className="link-quality-details" aria-label="Connection quality">
          <h3>Connection quality</h3>
          {peers.map((link) => {
            const peer = nodes.find((n) => n.id === (link.from === node.id ? link.to : link.from))
            const q = link.quality
            return (
              <div key={link.id}>
                <strong style={{color: qualityColor(q?.snr)}}>
                  {peer?.name ?? 'Unknown station'} ·{' '}
                  {q?.snr == null ? '—' : q.snr.toFixed(1) + ' dB'}
                </strong>
                <small>
                  {q?.source === 'receptions'
                    ? q.samples +
                      ' received packets / 24h' +
                      (q.direction === 'combined' ? ' · both directions' : ' · one direction')
                    : q?.source === 'neighbor'
                      ? 'Last reported neighbor SNR · direction not verified'
                      : 'No signal measurement'}
                </small>
                {q?.rssi != null && <small>Mean RSSI {q.rssi.toFixed(1)} dBm</small>}
                {q?.source !== 'unknown' && q && (
                  <small>Last evidence {formatRelativeTime(now, q.lastSeen)}</small>
                )}
              </div>
            )
          })}
        </section>
      )}
    </aside>
  )
}
