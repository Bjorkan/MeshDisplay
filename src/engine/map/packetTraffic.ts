import * as THREE from 'three'
import {MAX_TRAFFIC_EVENTS} from '../../shared/api'
import {packetSizeM, type PacketPresentation} from '../../shared/packetModels'
import type {Quality} from '../../shared/quality'
import type {Snapshot, TrafficEvent} from '../../shared/types'
import {PacketInstances} from './packetInstances'
import {TrafficTimeline} from './trafficTimeline'

export function packetCurve(a: THREE.Vector3 | undefined, b: THREE.Vector3 | undefined) {
  if (!a || !b || a.equals(b)) return undefined
  const midpoint = a.clone().lerp(b, 0.5)
  midpoint.y += Math.max(60, a.distanceTo(b) * 0.2)
  return new THREE.QuadraticBezierCurve3(a.clone(), midpoint, b.clone())
}

/** Shared packet rendering: one bounded dynamic point buffer plus optional GLBs.
 * Packet paths are independent of the static link budget. */
export class PacketTraffic {
  private readonly timeline = new TrafficTimeline<THREE.QuadraticBezierCurve3>()
  private readonly positions = new THREE.Float32BufferAttribute(
    new Float32Array(MAX_TRAFFIC_EVENTS * 3),
    3,
  ).setUsage(THREE.DynamicDrawUsage)
  private readonly points = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({
      color: '#fff5cb',
      size: 12,
      sizeAttenuation: false,
      depthWrite: false,
    }),
  )
  private readonly point = new THREE.Vector3()
  private readonly towardCamera = new THREE.Vector3()
  private readonly models: PacketInstances
  pulseCount = 0

  constructor(root: THREE.Group, ready: () => void) {
    this.models = new PacketInstances(root, ready)
    this.points.frustumCulled = false
    this.points.geometry.setAttribute('position', this.positions)
    this.points.geometry.setDrawRange(0, 0)
    root.add(this.points)
  }

  get hasWork() {
    return this.timeline.hasWork
  }

  linkProgress(key: string) {
    return this.timeline.linkProgress(key)
  }

  get count() {
    return this.models.count
  }

  get activeNames() {
    return this.models.activeNames
  }

  ingest(data: Snapshot, enabled: boolean) {
    this.timeline.ingest(
      data,
      performance.now(),
      enabled && !matchMedia('(prefers-reduced-motion: reduce)').matches,
    )
  }

  render(
    settings: PacketPresentation,
    quality: Quality,
    cameraPosition: THREE.Vector3 | undefined,
    resolve: (event: TrafficEvent) => THREE.QuadraticBezierCurve3 | undefined,
    extentPx: (point: THREE.Vector3, size: number) => number,
    refreshPaths = false,
  ) {
    if (!this.hasWork && this.pulseCount === 0 && this.models.count === 0) return
    const size = packetSizeM(settings.packetSize)
    const budget = quality === 'performance' ? 4 : quality === 'balanced' ? 8 : 12
    this.points.material.size = Math.max(8, Math.min(20, size * 2))
    this.models.begin()
    let pulses = 0
    for (const {event, path, t} of this.timeline.sample(performance.now(), resolve, refreshPaths)) {
      if (settings.packetDisplay === 'off') continue
      path.getPointAt(t, this.point)
      // Native links have a 4 m radius. Shift along the sightline so the
      // tube cannot hide the symbol. Preserve screen position and terrain depth.
      if (cameraPosition) {
        this.towardCamera.copy(cameraPosition).sub(this.point)
        const distance = this.towardCamera.length()
        if (distance > 0) this.point.addScaledVector(this.towardCamera, Math.min(6 / distance, 0.1))
      }
      if (settings.packetDisplay !== 'pulse' && this.models.count < budget) {
        const extent = extentPx(this.point, size)
        // Enlarge a reasonably close symbol, but never create giant regional GLBs.
        const scale = extent > 0 ? Math.max(1, Math.min(3, 16 / extent)) : 1
        if (this.models.add(event.payloadType, this.point, t, size * scale, extent * scale))
          continue
      }
      this.positions.setXYZ(pulses++, this.point.x, this.point.y, this.point.z)
    }
    this.models.end()
    this.positions.needsUpdate = true
    this.points.geometry.setDrawRange(0, pulses)
    this.pulseCount = pulses
  }

  dispose() {
    this.models.dispose()
    this.points.removeFromParent()
    this.points.geometry.dispose()
    this.points.material.dispose()
  }
}
