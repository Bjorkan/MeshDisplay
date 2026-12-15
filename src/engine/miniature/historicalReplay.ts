import * as THREE from 'three'
import type {Node, PacketHighlight} from '../../shared/types'
import {packetAssetName} from '../../shared/packetModels'
import {packetCurve} from '../map/packetTraffic'
import {PacketInstances} from '../map/packetInstances'
import {local, type Frame} from './geometry'

const INTRO_MS = 1200
const OUTRO_MS = 1800
const MAX_ROUTE_MS = 15000
const COLOR = '#b7c8ff'

/** Keep the route endpoints and, for receiver highlights, the actual mapped
 * receivers. An associated observer is rendered with its owning assembly. */
export function replayParticipants(highlight: PacketHighlight, nodes: Node[]) {
  const owners = new Map(nodes.map((node) => [node.id, node.assoc ?? node.id]))
  const ids = new Set(highlight.route.flatMap((leg) => [leg.from, leg.to]))
  if (highlight.kind === 'observers')
    for (const id of highlight.observerIds) ids.add(id)
  return new Set([...ids].flatMap((id) => {
    const owner = owners.get(id)
    return owner === undefined ? [] : [owner]
  }))
}

export function replayFrame(highlight: PacketHighlight, nodes: Node[], frame: Frame) {
  const ids = new Set(highlight.route.flatMap((leg) => [leg.from, leg.to]))
  const observers = new Set(highlight.kind === 'observers' ? highlight.observerIds : [])
  const points = nodes
    .filter(
      (n) =>
        (ids.has(n.id) || observers.has(n.id)) &&
        n.lat !== null &&
        n.lon !== null &&
        Number.isFinite(n.lat) &&
        Number.isFinite(n.lon) &&
        Math.abs(n.lat) < 85 &&
        Math.abs(n.lon) <= 180,
    )
    .map((node) => ({id: node.id, xy: local(frame, node.lon!, node.lat!)}))
  if (!points.length || [...ids].some((id) => !points.some((p) => p.id === id))) return
  const minX = Math.min(...points.map((p) => p.xy[0]))
  const maxX = Math.max(...points.map((p) => p.xy[0]))
  const minZ = Math.min(...points.map((p) => p.xy[1]))
  const maxZ = Math.max(...points.map((p) => p.xy[1]))
  return {
    x: (minX + maxX) / 2,
    z: (minZ + maxZ) / 2,
    halfWidthM: (maxX - minX) / 2,
    halfHeightM: (maxZ - minZ) / 2,
  }
}

/** Tight north-up overhead framing: fit the rectangular route to the actual
 * viewport rather than fitting its enclosing circle to the short edge. */
export function replayRange(
  bounds: NonNullable<ReturnType<typeof replayFrame>>,
  fov: number,
  aspect: number,
) {
  const vertical = Math.max(0.01, Math.tan((fov * Math.PI) / 360))
  const horizontal = vertical * Math.max(0.01, aspect)
  return Math.max(
    600,
    60 + Math.max((bounds.halfWidthM + 60) / horizontal, (bounds.halfHeightM + 60) / vertical) * 1.16,
  )
}

export class ReplayClock {
  private elapsed = 0
  private readonly legMs: number

  constructor(private readonly legs: number) {
    this.legMs = Math.min(2200, MAX_ROUTE_MS / Math.max(1, legs))
  }

  advance(dt: number) {
    this.elapsed += Math.min(100, Math.max(0, dt))
    const travel = this.elapsed - INTRO_MS
    const end = this.legs * this.legMs
    return {
      done: travel >= end + OUTRO_MS,
      index: Math.min(this.legs - 1, Math.max(0, Math.floor(travel / this.legMs))),
      t: travel < 0 ? 0 : travel >= end ? 1 : (travel % this.legMs) / this.legMs,
      moving: travel >= 0 && travel < end,
    }
  }
}

/** Historical replay has its own clock, geometry and caption. It never
 * touches live events, reaction lights, observed hop counts or link growth. */
export class HistoricalReplay {
  private readonly group = new THREE.Group()
  private readonly route = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: COLOR,
      transparent: true,
      opacity: 0.9,
      fog: false,
      depthWrite: false,
    }),
  )
  private readonly packet = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({color: COLOR, fog: false, toneMapped: false}),
  )
  private readonly observers = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({color: COLOR, size: 12, sizeAttenuation: false, fog: false}),
  )
  private readonly models: PacketInstances
  private payloadType: number | null = null
  private readonly caption: HTMLDivElement
  private curves: THREE.QuadraticBezierCurve3[] = []
  private clock: ReplayClock | undefined
  private readonly point = new THREE.Vector3()

  constructor(root: THREE.Group, host: HTMLElement, invalidate: () => void = () => {}) {
    this.models = new PacketInstances(this.group, invalidate)
    this.group.add(this.route, this.packet, this.observers)
    root.add(this.group)
    this.group.visible = false
    this.caption = document.createElement('div')
    this.caption.className = 'historical-replay'
    this.caption.hidden = true
    host.append(this.caption)
  }

  start(
    highlight: PacketHighlight,
    anchor: (id: string) => THREE.Vector3 | undefined,
    timeZone?: string,
  ) {
    this.stop()
    const curves: THREE.QuadraticBezierCurve3[] = []
    const segments: number[] = []
    for (const leg of highlight.route) {
      const curve = packetCurve(anchor(leg.from), anchor(leg.to))
      if (!curve) return false
      curves.push(curve)
      for (let i = 0; i < 32; i += 2) {
        const a = curve.getPointAt(i / 32)
        const b = curve.getPointAt((i + 1) / 32)
        segments.push(a.x, a.y, a.z, b.x, b.y, b.z)
      }
    }
    if (!curves.length) return false
    this.curves = curves
    this.route.geometry.dispose()
    this.route.geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments, 3))
    this.route.geometry.computeBoundingSphere()
    const receivers =
      highlight.kind === 'observers'
        ? highlight.observerIds.flatMap((id) => {
            const p = anchor(id)
            return p ? [p.x, p.y, p.z] : []
          })
        : []
    this.observers.geometry.dispose()
    this.observers.geometry.setAttribute('position', new THREE.Float32BufferAttribute(receivers, 3))
    this.observers.geometry.computeBoundingSphere()
    this.observers.visible = receivers.length > 0
    const title = document.createElement('strong')
    title.textContent =
      highlight.kind === 'distance'
        ? 'Replay · Longest resolved route · ' + highlight.distanceKm.toFixed(1) + ' km'
        : 'Replay · Most mapped observers · ' + highlight.observerCount
    const info = document.createElement('span')
    const date = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timeZone || undefined,
    }).format(highlight.heardAt)
    info.textContent =
      date +
      ' · Last 24h, ' +
      (highlight.source === 'beacon'
        ? 'Beacon candidate sample'
        : highlight.sampled
          ? 'local retained sample'
          : 'local retained data') +
      ' · ' +
      packetAssetName(highlight.payloadType)
        .replace(/^packet_/, '')
        .replace(/_/g, ' ')
    const note = document.createElement('span')
    note.textContent =
      highlight.kind === 'observers'
        ? 'One resolved route; dots mark mapped receivers (' + receivers.length / 3 + ' shown)'
        : 'Observed contiguous route segment; distance estimated from coordinates'
    this.caption.replaceChildren(title, info, note)
    this.caption.hidden = false
    this.clock = new ReplayClock(curves.length)
    this.payloadType = highlight.payloadType
    // Request the same payload-specific GLB used by live traffic during the intro.
    this.models.begin()
    this.models.add(this.payloadType, curves[0].v0, 0, 1, undefined)
    this.models.begin()
    this.models.end()
    this.group.visible = true
    this.packet.visible = false
    return true
  }

  advance(dt: number, camera: THREE.PerspectiveCamera, height: number) {
    if (!this.clock) return false
    const sample = this.clock.advance(dt)
    if (sample.done) {
      this.stop()
      return false
    }
    this.curves[sample.index].getPointAt(sample.t, this.point)
    this.packet.position.copy(this.point)
    const size = Math.max(
      5,
      Math.min(
        1000,
        (camera.position.distanceTo(this.point) * 32 * 2 * Math.tan((camera.fov * Math.PI) / 360)) /
          Math.max(1, height),
      ),
    )
    const scale = size * (0.5 + 0.5 * Math.sin(Math.PI * sample.t))
    this.models.begin()
    const modelled = sample.moving &&
      this.models.add(this.payloadType, this.point, sample.t, scale, camera.position)
    this.models.end()
    this.packet.scale.setScalar(scale)
    this.packet.visible = sample.moving && !modelled
    return true
  }

  stop() {
    this.clock = undefined
    this.models.begin()
    this.models.end()
    this.payloadType = null
    this.curves = []
    this.group.visible = false
    this.caption.hidden = true
  }

  dispose() {
    this.stop()
    this.models.dispose()
    this.group.removeFromParent()
    for (const item of [this.route, this.packet, this.observers]) {
      item.geometry.dispose()
      item.material.dispose()
    }
    this.caption.remove()
  }
}
