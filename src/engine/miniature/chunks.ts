import * as THREE from 'three'
import {buildingGeometry} from './buildingGeometry'
import {BUILDING_COLORS} from './retro'
import {
  DRAPE,
  GRID,
  MAX_CACHE,
  cover,
  meshLayout,
  surfaceHeight,
  tileAt,
  tileKey,
  type ChunkData,
  type ChunkRequest,
  type Frame,
} from './geometry'

type Chunk = {
  data: ChunkData
  group: THREE.Group
  texture: THREE.DataTexture
  ground: THREE.Mesh
  buildings: THREE.InstancedMesh[]
}
type Result = {key: string; data?: ChunkData; error?: string}

const layout = meshLayout(new Float32Array((GRID + 1) ** 2), 1)

/** A bounded resident set, with one worker and at most four requests in
 * flight. Keep the previous complete cover until the next is available.
 * A zoom gesture itself never creates, disposes or uploads chunk geometry. */
export class MiniatureChunks {
  private readonly worker = new Worker(new URL('./chunk.worker.ts', import.meta.url), {
    type: 'module',
  })
  private readonly cache = new Map<string, Chunk>()
  private readonly pending = new Set<string>()
  private readonly failed = new Map<string, number>()
  private readonly archetypes = {flat: buildingGeometry('flat'), gable: buildingGeometry('gable')}
  private readonly walls = new THREE.MeshLambertMaterial({
    color: '#ffffff',
    vertexColors: true,
    flatShading: true,
  })
  private active = new Set<string>()
  private wanted = new Map<string, ChunkRequest>()
  private moving = false
  private disposed = false
  private readonly root = new THREE.Group()
  private retry: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly frame: Frame,
    private readonly options: Omit<ChunkRequest, 'tile' | 'metres'>,
    scene: THREE.Scene,
    private readonly changed: () => void,
    private readonly status: (status: 'loading' | 'ready' | 'degraded' | 'fallback') => void,
  ) {
    scene.add(this.root)
    this.worker.onmessage = ({data}: MessageEvent<Result>) => {
      if (this.disposed) return
      this.pending.delete(data.key)
      if (data.data) {
        this.failed.delete(data.key)
        if (!this.cache.has(data.key)) this.cache.set(data.key, this.create(data.data))
      } else {
        this.failed.set(data.key, Date.now() + 8000)
      }
      this.evict()
      this.pump()
      this.commit()
    }
    this.worker.onerror = () => {
      if (!this.disposed) this.status(this.active.size ? 'degraded' : 'fallback')
    }
  }

  setMoving(moving: boolean) {
    this.moving = moving
  }

  request(x: number, z: number, zoom: number) {
    const tiles = cover(
      this.frame.x + x / this.frame.metres,
      this.frame.y + z / this.frame.metres,
      zoom,
    )
    this.wanted = new Map(
      tiles.map((tile) => [tileKey(tile), {tile, metres: this.frame.metres, ...this.options}]),
    )
    // Refresh access order for the target inventory.
    for (const key of this.wanted.keys()) {
      const chunk = this.cache.get(key)
      if (chunk) {
        this.cache.delete(key)
        this.cache.set(key, chunk)
      }
    }
    if (!this.active.size) this.status('loading')
    this.commit()
    this.pump()
  }

  private pump() {
    if (this.disposed || this.moving) return
    clearTimeout(this.retry)
    let retryAt = Infinity
    for (const [key, request] of this.wanted) {
      if (this.cache.has(key) || this.pending.has(key)) continue
      const failedUntil = this.failed.get(key) ?? 0
      if (failedUntil > Date.now()) {
        retryAt = Math.min(retryAt, failedUntil)
        continue
      }
      if (this.pending.size >= 4) break
      this.pending.add(key)
      this.worker.postMessage(request)
    }
    if (Number.isFinite(retryAt)) {
      if (!this.active.size) this.status('fallback')
      else this.status('degraded')
      this.retry = setTimeout(() => this.pump(), Math.max(50, retryAt - Date.now()))
    }
  }

  private create(data: ChunkData): Chunk {
    const size = this.frame.metres / 2 ** data.tile.z
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(layout.uv, 2))
    geometry.setIndex(new THREE.BufferAttribute(layout.indices, 1))
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const texture = new THREE.DataTexture(data.colors, DRAPE, DRAPE, THREE.RGBAFormat)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.needsUpdate = true
    const ground = new THREE.Mesh(
      geometry,
      new THREE.MeshLambertMaterial({map: texture, flatShading: true, side: THREE.DoubleSide}),
    )
    const group = new THREE.Group()
    group.position.set(
      (data.tile.x / 2 ** data.tile.z - this.frame.x) * this.frame.metres,
      0,
      (data.tile.y / 2 ** data.tile.z - this.frame.y) * this.frame.metres,
    )
    group.add(ground)
    const buildings: THREE.InstancedMesh[] = []
    for (const roof of ['flat', 'gable'] as const) {
      const items = data.buildings.filter((building) => building.roof === roof)
      if (!items.length) continue
      const batch = new THREE.InstancedMesh(this.archetypes[roof], this.walls, items.length)
      const dummy = new THREE.Object3D()
      const color = new THREE.Color()
      for (const [i, b] of items.entries()) {
        // Use the rendered terrain and extend the base to the lowest corner.
        const center = surfaceHeight(data.heights, b.u, b.v)
        let base = center
        const cos = Math.cos(b.rotation)
        const sin = Math.sin(b.rotation)
        for (const dx of [-b.width / 2, b.width / 2]) {
          for (const dz of [-b.depth / 2, b.depth / 2]) {
            base = Math.min(
              base,
              surfaceHeight(data.heights, b.u + cos * dx + sin * dz, b.v - sin * dx + cos * dz),
            )
          }
        }
        dummy.position.set(b.u * size, base, b.v * size)
        dummy.rotation.set(0, b.rotation, 0)
        dummy.scale.set(b.width * size, b.height + center - base, b.depth * size)
        dummy.updateMatrix()
        batch.setMatrixAt(i, dummy.matrix)
        batch.setColorAt(i, color.set(BUILDING_COLORS[b.color]))
      }
      batch.instanceMatrix.needsUpdate = true
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true
      batch.computeBoundingSphere()
      group.add(batch)
      buildings.push(batch)
    }
    return {data, group, texture, ground, buildings}
  }

  private commit() {
    if (this.disposed || this.moving || !this.wanted.size) return
    const complete = [...this.wanted.keys()].every((key) => this.cache.has(key))
    // First load: progressively reveal terrain as it arrives. Later zoom
    // transitions are atomic, keeping the previous LOD visible.
    if (!complete && this.active.size && [...this.active].some((key) => !this.wanted.has(key)))
      return
    const next = new Set([...this.wanted.keys()].filter((key) => this.cache.has(key)))
    if (!next.size) return
    if (next.size === this.active.size && [...next].every((key) => this.active.has(key))) return
    for (const key of this.active) if (!next.has(key)) this.cache.get(key)?.group.removeFromParent()
    for (const key of next) if (!this.active.has(key)) this.root.add(this.cache.get(key)!.group)
    this.active = next
    this.evict()
    const degraded = [...next].some((key) => !this.cache.get(key)!.data.vectorReady)
    this.status(degraded ? 'degraded' : complete ? 'ready' : 'loading')
    this.changed()
  }

  height(x: number, z: number): number | null {
    if (!this.options.demUrl) return 0
    const key = this.active.values().next().value
    if (!key) return null
    const level = this.cache.get(key)!.data.tile.z
    const wx = this.frame.x + x / this.frame.metres
    const wy = this.frame.y + z / this.frame.metres
    const tile = tileAt(wx, wy, level)
    const id = tileKey(tile)
    if (!this.active.has(id)) return null
    return surfaceHeight(
      this.cache.get(id)!.data.heights,
      wx * 2 ** level - tile.x,
      wy * 2 ** level - tile.y,
    )
  }

  stats() {
    const chunks = [...this.active].map((key) => this.cache.get(key)!)
    return {
      chunks: chunks.length,
      cached: this.cache.size,
      level: chunks[0]?.data.tile.z ?? 0,
      triangles: (chunks.length * layout.indices.length) / 3,
      buildings: chunks.reduce((n, c) => n + c.data.buildings.length, 0),
      gabledBuildings: chunks.reduce(
        (n, c) => n + c.data.buildings.filter((b) => b.roof === 'gable').length,
        0,
      ),
      buildingBatches: chunks.reduce((n, c) => n + c.buildings.length, 0),
      vectorTiles: chunks.filter((c) => c.data.vectorReady && this.options.vectorUrl).length,
    }
  }

  private release(chunk: Chunk) {
    chunk.group.removeFromParent()
    chunk.ground.geometry.dispose()
    const material = chunk.ground.material as THREE.Material
    material.dispose()
    chunk.texture.dispose()
    for (const batch of chunk.buildings) batch.dispose()
  }

  private evict() {
    for (const [key, chunk] of this.cache) {
      if (this.cache.size <= MAX_CACHE) break
      if (this.active.has(key) || this.wanted.has(key)) continue
      this.cache.delete(key)
      this.release(chunk)
    }
    for (const [key, until] of this.failed) {
      if (!this.wanted.has(key) || until < Date.now() - 60000) this.failed.delete(key)
    }
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.retry)
    this.worker.terminate()
    for (const chunk of this.cache.values()) this.release(chunk)
    this.cache.clear()
    this.pending.clear()
    this.root.removeFromParent()
    for (const geometry of Object.values(this.archetypes)) geometry.dispose()
    this.walls.dispose()
  }
}
