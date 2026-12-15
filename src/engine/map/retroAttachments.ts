import * as THREE from 'three'
import {InstanceSpotlight} from './instanceSpotlight'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {
  createInstanceBatch,
  flattenPrimitives,
  updateBatchBounds,
  type StationPrimitive,
} from './stationAssets'
import {
  CABLE_START,
  CABLE_END,
  STATION_CABLE_PORT,
  stationScale,
  STATION_MODEL_BASE_URL,
  type StationModelFamily,
} from './stationModelCatalogue'

const loader = new GLTFLoader()
const files = new Map<string, Promise<StationPrimitive[]>>()
const allowed = new Set([
  'observer_cable',
  'packet_request',
  'packet_response',
  'packet_text',
  'packet_ack',
  'packet_advert',
  'packet_group_text',
  'packet_group_data',
  'packet_anonymous_request',
  'packet_path',
  'packet_trace',
  'packet_multipart',
  'packet_control',
  'packet_raw',
  'packet_unknown',
])

/** Finite catalogue, shared across engines, no per-instance asset requests. */
export function loadRetroAttachment(name: string) {
  if (!allowed.has(name)) return Promise.reject(new Error('Unknown retro asset'))
  const existing = files.get(name)
  if (existing) return existing
  const promise = loader
    .loadAsync(STATION_MODEL_BASE_URL + '/' + name + '.glb')
    .then(({scene}) => {
      const primitives = flattenPrimitives(scene)
      if (!primitives.length) throw new Error('Empty retro asset: ' + name)
      return primitives
    })
    .catch((error: unknown) => {
      files.delete(name)
      throw error
    })
  files.set(name, promise)
  return promise
}

/** Preserve the approved cable shape on level ground. On a slope, shear
 * vertically along its length so both ports remain exact. Omit the cable
 * on steep or degenerate sites rather than stretch it into a giant bridge. */
export function cableTransform(
  family: StationModelFamily,
  primary: THREE.Vector3,
  observer: THREE.Vector3,
  yaw = 0,
  factor = 1,
): THREE.Matrix4 | null {
  const scale = stationScale(family) * factor
  const up = new THREE.Vector3(0, 1, 0)
  const start = new THREE.Vector3(...STATION_CABLE_PORT[family])
    .multiplyScalar(scale)
    .applyAxisAngle(up, yaw)
    .add(primary)
  const end = new THREE.Vector3(...STATION_CABLE_PORT.observer)
    .multiplyScalar(stationScale('observer') * factor)
    .applyAxisAngle(up, yaw)
    .add(observer)
  const delta = end.clone().sub(start)
  const horizontal = Math.hypot(delta.x, delta.z)
  if (horizontal < 1 || Math.abs(delta.y) > horizontal * 0.35) return null
  const x = delta.clone().divideScalar(CABLE_END[0] - CABLE_START[0])
  const y = new THREE.Vector3(0, scale, 0)
  const z = new THREE.Vector3(-delta.z, 0, delta.x).normalize().multiplyScalar(scale)
  const matrix = new THREE.Matrix4().makeBasis(x, y, z)
  const offset = new THREE.Vector3(...CABLE_START).applyMatrix4(matrix)
  matrix.setPosition(start.sub(offset))
  return matrix
}

export class RetroCableBatch {
  private meshes: THREE.InstancedMesh[] = []
  private spotlights: InstanceSpotlight[] = []
  private primitives: StationPrimitive[] = []
  private requested = false
  private disposed = false
  private signature = ''
  count = 0

  constructor(
    private readonly root: THREE.Group,
    private readonly ready: () => void,
  ) {}

  update(matrices: THREE.Matrix4[], owners: string[] = []) {
    if (this.disposed) return
    if (matrices.length && !this.requested) {
      this.requested = true
      void loadRetroAttachment('observer_cable')
        .then((primitives) => {
          if (this.disposed) return
          this.primitives = primitives
          this.meshes = primitives.map((p) => createInstanceBatch(p, 500))
          this.spotlights = this.meshes.map((mesh) => new InstanceSpotlight(mesh))
          this.root.add(...this.meshes)
          this.signature = ''
          this.ready()
        })
        .catch(() => {
          /* Keep the terminal and station visible on asset failure. */
        })
    }
    const sig = JSON.stringify([owners, matrices.map((matrix) => matrix.elements)])
    if (sig === this.signature) return
    this.signature = sig
    this.count = this.meshes.length ? Math.min(500, matrices.length) : 0
    const scratch = new THREE.Matrix4()
    for (const [i, mesh] of this.meshes.entries()) {
      for (let j = 0; j < this.count; j++)
        mesh.setMatrixAt(j, scratch.multiplyMatrices(matrices[j], this.primitives[i].matrix))
      mesh.count = this.count
      mesh.visible = this.count > 0
      this.spotlights[i].capture(owners.slice(0, this.count))
      if (mesh.count) updateBatchBounds(mesh)
    }
  }

  spotlight(keep: ReadonlySet<string>, others: number, jump?: {id: string; matrix: THREE.Matrix4}) {
    for (const spotlight of this.spotlights) spotlight.apply(keep, others, jump)
  }

  dispose() {
    this.disposed = true
    for (const spotlight of this.spotlights) spotlight.dispose()
    for (const mesh of this.meshes) {
      mesh.removeFromParent()
      mesh.dispose()
    }
    this.meshes = []
    this.count = 0
  }
}
