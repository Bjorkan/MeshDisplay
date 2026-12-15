import * as THREE from 'three'
import {packetAssetName} from '../../shared/packetModels'
import {createInstanceBatch, type StationPrimitive} from './stationAssets'
import {loadRetroAttachment} from './retroAttachments'

const MAX_MODELS = 12
const MAX_CACHED_MODELS = 14
const REFERENCE_SIZE = 0.4
const MIN_EXTENT = 12
type Batch = {primitives: StationPrimitive[]; meshes: THREE.InstancedMesh[]; used: number}

/** Bounded, lazily loaded per-payload GPU instances. An unloaded model,
 * distant packet or over-budget packet uses the existing cheap pulse. */
export class PacketInstances {
  private readonly batches = new Map<string, Batch>()
  private readonly requested = new Set<string>()
  private readonly scratch = new THREE.Object3D()
  private readonly matrix = new THREE.Matrix4()
  private disposed = false
  count = 0
  get activeNames(): string {
    return [...this.batches]
      .filter(([, batch]) => batch.used > 0)
      .map(([name]) => name)
      .join(',')
  }

  constructor(
    private readonly root: THREE.Group,
    private readonly ready: () => void,
  ) {}

  begin() {
    this.count = 0
    for (const batch of this.batches.values()) batch.used = 0
  }

  add(
    payload: number | null | undefined,
    point: THREE.Vector3,
    t: number,
    sizeM: number,
    extentPx: number,
  ): boolean {
    if (
      this.disposed ||
      this.count >= MAX_MODELS ||
      !Number.isFinite(extentPx) ||
      extentPx < MIN_EXTENT
    )
      return false
    const name = packetAssetName(payload)
    const batch = this.batches.get(name)
    if (!batch) {
      if (!this.requested.has(name) && this.requested.size < MAX_CACHED_MODELS) {
        this.requested.add(name)
        void loadRetroAttachment(name)
          .then((primitives) => {
            if (this.disposed) return
            const meshes = primitives.map((p) => createInstanceBatch(p, MAX_MODELS))
            this.root.add(...meshes)
            this.batches.set(name, {primitives, meshes, used: 0})
            this.ready()
          })
          .catch(() => {
            /* Keep lightweight pulse if asset is unavailable. */
          })
      }
      return false
    }
    const index = batch.used++
    this.count++
    this.scratch.position.copy(point)
    this.scratch.rotation.set(
      0.1 * Math.sin(t * Math.PI * 2),
      0.45 + t * 0.7,
      0.06 * Math.sin(t * Math.PI * 2),
    )
    this.scratch.scale.setScalar(sizeM / REFERENCE_SIZE)
    this.scratch.updateMatrix()
    for (const [i, mesh] of batch.meshes.entries())
      mesh.setMatrixAt(
        index,
        this.matrix.multiplyMatrices(this.scratch.matrix, batch.primitives[i].matrix),
      )
    return true
  }

  end() {
    for (const batch of this.batches.values()) {
      for (const mesh of batch.meshes) {
        mesh.count = batch.used
        mesh.visible = batch.used > 0
        if (batch.used) mesh.instanceMatrix.needsUpdate = true
      }
    }
  }

  dispose() {
    this.disposed = true
    for (const batch of this.batches.values())
      for (const mesh of batch.meshes) {
        mesh.removeFromParent()
        mesh.dispose()
      }
    this.batches.clear()
    this.count = 0
  }
}
