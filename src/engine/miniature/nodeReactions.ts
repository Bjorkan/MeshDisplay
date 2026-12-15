import * as THREE from 'three'
import type {TrafficEvent} from '../../shared/types'
import type {Quality} from '../../shared/quality'
import type {HopPhase} from '../map/trafficTimeline'
import {NodeActivity, REACTION_MS} from './nodeActivity'

const MAX_VISIBLE = 24
const RECEIVE = new THREE.Color('#a9d8b7')
const SEND = new THREE.Color('#edcb77')

/** A single small instance batch, with no light sources, textures or station
 * rebuild. Anchors are supplied by the current station presentation. */
export class NodeReactions {
  private readonly activity = new NodeActivity()
  private readonly mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({fog: false, toneMapped: false}),
    MAX_VISIBLE,
  )
  private readonly matrix = new THREE.Matrix4()
  private readonly position = new THREE.Vector3()
  private readonly projected = new THREE.Vector3()
  private readonly direction = new THREE.Vector3()
  private readonly offset = new THREE.Vector3()

  constructor(root: THREE.Group) {
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    root.add(this.mesh)
  }

  record(event: TrafficEvent, phase: HopPhase, at: number) {
    this.activity.record(event, phase, at)
  }

  render(
    now: number,
    enabled: boolean,
    quality: Quality,
    camera: THREE.PerspectiveCamera,
    height: number,
    anchor: (id: string) => THREE.Vector3 | undefined,
  ) {
    if (!enabled) this.activity.clear()
    const active = this.activity.active(now)
    const budget = quality === 'performance' ? 8 : quality === 'balanced' ? 16 : MAX_VISIBLE
    const focal = height / (2 * Math.tan((camera.fov * Math.PI) / 360))
    camera.getWorldDirection(this.direction)
    let count = 0
    for (let i = active.length - 1; i >= 0 && count < budget; i--) {
      const event = active[i]
      const point = anchor(event.id)
      if (!point) continue
      this.projected.copy(point).project(camera)
      if (
        Math.abs(this.projected.x) > 1 ||
        Math.abs(this.projected.y) > 1 ||
        Math.abs(this.projected.z) > 1
      )
        continue
      const depth = this.offset.copy(point).sub(camera.position).dot(this.direction)
      if (depth <= 1 || focal <= 0) continue
      const fraction = Math.max(0, 1 - (now - event.at) / REACTION_MS)
      const size = Math.min(42, Math.max(2, (6 * depth) / focal)) * (0.4 + 0.6 * fraction)
      this.position.copy(point)
      this.position.x += event.phase === 'arrival' ? -size * 0.65 : size * 0.65
      this.position.y += size * 0.75
      this.matrix.makeScale(size, size, size).setPosition(this.position)
      this.mesh.setMatrixAt(count, this.matrix)
      this.mesh.setColorAt(count++, event.phase === 'arrival' ? RECEIVE : SEND)
    }
    this.mesh.count = count
    this.mesh.visible = count > 0
    if (count) {
      this.mesh.instanceMatrix.needsUpdate = true
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    }
    return active.length > 0
  }

  get count() {
    return this.mesh.count
  }

  dispose() {
    this.activity.clear()
    this.mesh.removeFromParent()
    this.mesh.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
