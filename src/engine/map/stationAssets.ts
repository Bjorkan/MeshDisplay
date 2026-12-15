import * as THREE from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {
  STATION_MODEL_ANCHORS,
  STATION_CABLE_PORT,
  STATION_REFERENCE_HEIGHT_M,
  modelUrl,
  type LodIndex,
  type StationModelFamily,
} from './stationModelCatalogue'

/** Model-local anchor positions in metres, read from the loaded hierarchy. */
export type StationAnchorSet = {
  mountBase: THREE.Vector3
  antennaTip: THREE.Vector3
  antennaCenter: THREE.Vector3
  labelAnchor: THREE.Vector3
  cablePort: THREE.Vector3
}

export type StationPrimitive = {
  geometry: THREE.BufferGeometry
  material: THREE.Material | THREE.Material[]
  /** Flattened local transform of the authored mesh part. */
  matrix: THREE.Matrix4
}

export type StationAsset = {
  family: StationModelFamily
  lod: LodIndex
  anchors: StationAnchorSet
  primitives: StationPrimitive[]
  heightM: number
  bytes: number
}

export type StationAssetError = {family: StationModelFamily; lod: LodIndex; message: string}

const loader = new GLTFLoader()
const cache = new Map<string, Promise<StationAsset>>()
const errors: StationAssetError[] = []

function key(family: StationModelFamily, lod: LodIndex): string {
  return `${family}#${lod}`
}

function findAnchor(object: THREE.Object3D, name: string): THREE.Vector3 {
  const node = object.getObjectByName(name)
  if (!node) throw new Error(`anchor ${name} missing from hierarchy`)
  const position = new THREE.Vector3()
  node.getWorldPosition(position)
  return position
}

/** Load and validate one GLB. Cached for the asset lifetime; geometry and
 * materials are shared by every instance batch, never reloaded per LOD
 * switch or per node. Rejects visibly on invalid assets. */
export function loadStationAsset(family: StationModelFamily, lod: LodIndex): Promise<StationAsset> {
  const cacheKey = key(family, lod)
  const cached = cache.get(cacheKey)
  if (cached) return cached
  const load = loader
    .loadAsync(modelUrl(family, lod))
    .then((gltf) => {
      const asset = validateStationAsset(family, lod, gltf.scene, 0)
      const errorIndex = errors.findIndex((entry) => entry.family === family && entry.lod === lod)
      if (errorIndex !== -1) errors.splice(errorIndex, 1)
      return asset
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      cache.delete(cacheKey)
      if (!errors.some((entry) => entry.family === family && entry.lod === lod)) {
        errors.push({family, lod, message})
      }
      throw error
    })
  cache.set(cacheKey, load)
  return load
}

/** Validate a parsed scene without fetching: dimensions, anchors, parts. */
export function validateStationAsset(
  family: StationModelFamily,
  lod: LodIndex,
  object: THREE.Object3D,
  bytes: number,
): StationAsset {
  object.updateMatrixWorld(true)
  const anchors: StationAnchorSet = {
    mountBase: findAnchor(object, 'mount_base'),
    antennaTip: findAnchor(object, 'antenna_tip'),
    antennaCenter: findAnchor(object, 'antenna_center'),
    labelAnchor: findAnchor(object, 'label_anchor'),
    cablePort: findAnchor(object, 'cable_port'),
  }
  const nominal = STATION_MODEL_ANCHORS[family]
  const tolerance = 0.02
  const entries: [keyof StationAnchorSet, number][] = [
    ['mountBase', nominal.mountBase],
    ['antennaTip', nominal.antennaTip],
    ['antennaCenter', nominal.antennaCenter],
    ['labelAnchor', nominal.labelAnchor],
  ]
  for (const [name, expected] of entries) {
    // Anchors share the ground plane; only the height carries meaning.
    if (Math.abs(anchors[name].y - expected) > tolerance) {
      throw new Error(
        `anchor ${name} height ${anchors[name].y.toFixed(3)} m differs from manifest ${expected} m`,
      )
    }
  }
  if (anchors.cablePort.distanceTo(new THREE.Vector3(...STATION_CABLE_PORT[family])) > tolerance) {
    throw new Error('cable_port differs from approved manifest')
  }
  const bounds = new THREE.Box3().setFromObject(object)
  const size = bounds.getSize(new THREE.Vector3())
  const heightM = size.y
  const reference = STATION_REFERENCE_HEIGHT_M[family]
  if (Math.abs(heightM - reference) > 0.05) {
    throw new Error(`asset height ${heightM.toFixed(3)} m differs from reference ${reference} m`)
  }
  const primitives = flattenPrimitives(object)
  if (primitives.length === 0) throw new Error('no renderable mesh primitives found')
  return {family, lod, anchors, primitives, heightM, bytes}
}

export function flattenPrimitives(object: THREE.Object3D): StationPrimitive[] {
  object.updateMatrixWorld(true)
  const primitives: StationPrimitive[] = []
  object.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return
    const mesh = child as THREE.Mesh
    const geometry = mesh.geometry as THREE.BufferGeometry
    if (!geometry.getAttribute('position') || geometry.getAttribute('position').count === 0) {
      return
    }
    if (!mesh.material) return
    primitives.push({geometry, material: mesh.material, matrix: mesh.matrixWorld.clone()})
  })
  return primitives
}

/** Visible asset load failures for diagnostics. */
export function stationAssetErrors(): StationAssetError[] {
  return [...errors]
}

/** Drop cached assets and release ownership exactly once. Call only when no
 * landmark module references the assets anymore. */
export function disposeStationAssets() {
  const seen = new Set<THREE.BufferGeometry>()
  const seenMaterials = new Set<THREE.Material>()
  for (const pending of cache.values()) {
    void pending.then((asset) => {
      for (const primitive of asset.primitives) {
        if (!seen.has(primitive.geometry)) {
          seen.add(primitive.geometry)
          primitive.geometry.dispose()
        }
        for (const material of ([] as THREE.Material[]).concat(primitive.material)) {
          if (!seenMaterials.has(material)) {
            seenMaterials.add(material)
            material.dispose()
          }
        }
      }
    })
  }
  cache.clear()
  errors.length = 0
}

/** One InstancedMesh batch for a single authored primitive. Capacity covers
 * the mapped-node cap; count follows the current assignment. */
export function createInstanceBatch(
  primitive: StationPrimitive,
  capacity: number,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(primitive.geometry, primitive.material, capacity)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.count = 0
  mesh.frustumCulled = false
  return mesh
}

const scratchMatrix = new THREE.Matrix4()
const scratchPosition = new THREE.Vector3()
const scratchQuaternion = new THREE.Quaternion()
const scratchScale = new THREE.Vector3()
const up = new THREE.Vector3(0, 1, 0)

/** Write one instance transform: uniform world scale about the ground
 * anchor, stable per-station heading. Never varies with zoom or LOD. */
export function writeInstanceTransform(
  mesh: THREE.InstancedMesh,
  index: number,
  ground: THREE.Vector3,
  scale: number,
  primitiveMatrix: THREE.Matrix4,
  yaw = 0,
) {
  scratchPosition.copy(ground)
  scratchQuaternion.setFromAxisAngle(up, yaw)
  scratchScale.setScalar(scale)
  scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale)
  scratchMatrix.multiply(primitiveMatrix)
  mesh.setMatrixAt(index, scratchMatrix)
}

/** Refresh the instanced bounding volume after an assignment change. */
export function updateBatchBounds(mesh: THREE.InstancedMesh) {
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  if (mesh.boundingSphere) mesh.frustumCulled = true
}
