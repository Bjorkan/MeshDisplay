import * as THREE from 'three'
import {MAX_TRAFFIC_EVENTS} from '../../shared/api'
import {
  packetModelPresentation,
  packetPeakPx,
  packetPopScale,
  type PacketPresentation,
} from '../../shared/packetModels'
import type {Quality} from '../../shared/quality'
import type {Snapshot, TrafficEvent} from '../../shared/types'
import {PacketInstances} from './packetInstances'
import {TrafficTimeline, type HopReaction} from './trafficTimeline'

export function packetCurve(a: THREE.Vector3 | undefined, b: THREE.Vector3 | undefined) {
  if (!a || !b || a.equals(b)) return undefined
  const midpoint = a.clone().lerp(b, 0.5)
  midpoint.y += Math.max(60, a.distanceTo(b) * 0.2)
  return new THREE.QuadraticBezierCurve3(a.clone(), midpoint, b.clone())
}

/** Outlined voxel-style fallback that remains visible over any map colour. */
function pulseTexture() {
  const side = 32
  const data = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const d = Math.abs(x + 0.5 - side / 2) + Math.abs(y + 0.5 - side / 2)
      if (d > 15) continue
      data.set(d > 11 ? [19, 30, 34, 255] : [255, 229, 126, 255], (y * side + x) * 4)
    }
  }
  const texture = new THREE.DataTexture(data, side, side)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  return texture
}

/** Shared packet rendering: one bounded dynamic point buffer plus optional GLBs.
 * Packet paths are independent of the static link budget. */
export class PacketTraffic {
  private readonly timeline = new TrafficTimeline<THREE.QuadraticBezierCurve3>()
  private readonly positions = new THREE.Float32BufferAttribute(
    new Float32Array(MAX_TRAFFIC_EVENTS * 3),
    3,
  ).setUsage(THREE.DynamicDrawUsage)
  private readonly pulseScales = new THREE.Float32BufferAttribute(
    new Float32Array(MAX_TRAFFIC_EVENTS),
    1,
  ).setUsage(THREE.DynamicDrawUsage)
  private readonly points = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({
      map: pulseTexture(),
      size: 64,
      transparent: true,
      alphaTest: 0.1,
      fog: false,
      toneMapped: false,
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
    this.points.geometry.setAttribute('packetScale', this.pulseScales)
    this.points.geometry.setDrawRange(0, 0)
    this.points.renderOrder = 20
    this.points.material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'attribute float packetScale;\n' +
        shader.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * packetScale;')
    }
    this.points.material.customProgramCacheKey = () => 'packet-pop-v1'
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
    onVisible?: (event: TrafficEvent, point: THREE.Vector3, t: number, extent: number) => void,
    onReaction?: HopReaction,
    showEvent?: (event: TrafficEvent) => boolean,
  ) {
    if (!this.hasWork && this.pulseCount === 0 && this.models.count === 0) return
    const budget = quality === 'performance' ? 8 : quality === 'balanced' ? 16 : 24
    this.points.material.size = packetPeakPx(settings.packetSize)
    this.models.begin()
    let pulses = 0
    for (const {event, path, t} of this.timeline.sample(
      performance.now(),
      resolve,
      refreshPaths,
      settings.packetDisplay !== 'off' ? onReaction : undefined,
    )) {
      if (settings.packetDisplay === 'off' || (showEvent && !showEvent(event))) continue
      path.getPointAt(t, this.point)
      const presentation = packetModelPresentation(settings.packetSize, extentPx(this.point, 1), t)
      if (!presentation) continue
      // Clear the beam along the sightline without altering the map route.
      // Keep terrain depth tests; never draw packets through hills.
      if (cameraPosition) {
        this.towardCamera.copy(cameraPosition).sub(this.point)
        const distance = this.towardCamera.length()
        if (distance > 0) {
          const lift = Math.max(6, presentation.sizeM * 0.55)
          this.point.addScaledVector(this.towardCamera, Math.min(lift / distance, 0.08))
        }
      }
      if (
        settings.packetDisplay !== 'pulse' &&
        presentation.useModel &&
        this.models.count < budget &&
        this.models.add(event.payloadType, this.point, t, presentation.sizeM, cameraPosition)
      ) {
        onVisible?.(event, this.point, t, presentation.extentPx)
        continue
      }
      onVisible?.(event, this.point, t, packetPeakPx(settings.packetSize) * packetPopScale(t))
      this.positions.setXYZ(pulses, this.point.x, this.point.y, this.point.z)
      this.pulseScales.setX(pulses++, packetPopScale(t))
    }
    this.models.end()
    this.positions.needsUpdate = true
    this.pulseScales.needsUpdate = true
    this.points.geometry.setDrawRange(0, pulses)
    this.pulseCount = pulses
  }

  dispose() {
    this.models.dispose()
    this.points.removeFromParent()
    this.points.geometry.dispose()
    this.points.material.map?.dispose()
    this.points.material.dispose()
  }
}
