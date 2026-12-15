import * as THREE from 'three'
import {buildingGeometry} from './buildingGeometry'
import {BUILDING_COLORS} from './retro'
import {fadeProgress, installLodFade, LOD_FADE_MS, type FadeMode} from './lodTransition'
import {
  terrainDrapeSize,
  buildingTerrainRange,
  GRID,
  MAX_CACHE,
  cover,
  prefetchLevel,
  horizonLayers,
  tileExtent,
  containsExtent,
  type Tile,
  type TileExtent,
  meshLayout,
  surfaceHeight,
  terrainPositions,
  terrainEdgeMatches,
  tileAt,
  tileKey,
  type ChunkData,
  type ChunkRequest,
  type Frame,
} from './geometry'

type Chunk = {
  data: ChunkData
  positions: Float32Array
  group: THREE.Group
  texture: THREE.DataTexture
  ground: THREE.Mesh
  fadeMode: FadeMode
  buildings: THREE.InstancedMesh[]
  buildingBounds: THREE.Box3[]
  footprint: THREE.Box2
}
type Result = {key: string; data?: ChunkData; error?: string}

const layout = meshLayout(new Float32Array((GRID + 1) ** 2), 1)

/** A bounded resident set, with one worker and at most four requests in
 * flight. Keep the previous complete cover until the next is available.
 * Warm an adjacent level in the same bounded cache and prepare one chunk per frame. */
export class MiniatureChunks {
  private readonly worker = new Worker(new URL('./chunk.worker.ts', import.meta.url), {
    type: 'module',
  })
  private readonly cache = new Map<string, Chunk>()
  private readonly pending = new Set<string>()
  private readonly staged = new Map<string, ChunkData>()
  private readonly fade = {value: 1}
  private readonly oldWalls: THREE.MeshLambertMaterial
  private readonly newWalls: THREE.MeshLambertMaterial
  private outgoing = new Set<string>()
  private fadeStart = 0
  private level: number | undefined
  private transitions = 0
  private seamMismatches = 0
  private readonly failed = new Map<string, number>()
  private readonly archetypes = {flat: buildingGeometry('flat'), gable: buildingGeometry('gable')}
  private readonly walls = new THREE.MeshLambertMaterial({
    color: '#ffffff',
    vertexColors: true,
    flatShading: true,
  })
  private active = new Set<string>()
  private wanted = new Map<string, ChunkRequest>()
  private warm = new Map<string, ChunkRequest>()
  private horizon = new Map<string, ChunkRequest>()
  private horizonVisible = new Set<string>()
  private desiredHorizon: Tile[][] = []
  private visibleHorizon: Tile[][] = []
  private horizonSignature = ''
  private lastZoom: number | undefined
  private zoomDirection = 1
  private moving = false
  private disposed = false
  private readonly root = new THREE.Group()
  private retry: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly frame: Frame,
    private readonly options: Omit<ChunkRequest, 'tile' | 'metres'>,
    scene: THREE.Scene,
    private readonly changed: () => void,
    private readonly invalidate: () => void,
    private readonly status: (status: 'loading' | 'ready' | 'degraded' | 'fallback') => void,
  ) {
    scene.add(this.root)
    this.oldWalls = this.walls.clone()
    this.newWalls = this.walls.clone()
    installLodFade(this.walls, this.fade, {value: 0})
    installLodFade(this.oldWalls, this.fade, {value: -1})
    installLodFade(this.newWalls, this.fade, {value: 1})
    this.worker.onmessage = ({data}: MessageEvent<Result>) => {
      if (this.disposed) return
      this.pending.delete(data.key)
      if (data.data) {
        this.failed.delete(data.key)
        if (
          !this.cache.has(data.key) &&
          (this.wanted.has(data.key) || this.warm.has(data.key) || this.horizon.has(data.key))
        )
          this.staged.set(data.key, data.data)
      } else {
        this.failed.set(data.key, Date.now() + 8000)
      }
      this.evict()
      this.pump()
      this.invalidate()
    }
    this.worker.onerror = () => {
      if (!this.disposed) this.status(this.active.size ? 'degraded' : 'fallback')
    }
  }

  setMoving(moving: boolean) {
    this.moving = moving
    if (!moving) this.invalidate()
  }

  request(x: number, z: number, zoom: number) {
    const wx = this.frame.x + x / this.frame.metres
    const wy = this.frame.y + z / this.frame.metres
    if (this.lastZoom !== undefined && Math.abs(zoom - this.lastZoom) > 0.01)
      this.zoomDirection = Math.sign(zoom - this.lastZoom)
    this.lastZoom = zoom
    const tiles = cover(wx, wy, zoom, this.level)
    this.level = tiles[0].z
    const adjacent = prefetchLevel(zoom, this.level, this.zoomDirection)
    const warm = adjacent === this.level ? [] : cover(wx, wy, adjacent + 1, adjacent)
    const unchanged = (tiles: ChunkRequest['tile'][], requests: Map<string, ChunkRequest>) =>
      tiles.length === requests.size && tiles.every((tile) => requests.has(tileKey(tile)))
    const layers = horizonLayers(tiles, this.frame.metres)
    const outer = layers.flat()
    const speculative = outer.length ? warm.slice(0, 12) : warm
    if (unchanged(tiles, this.wanted) && unchanged(speculative, this.warm)) return
    const requests = (tiles: ChunkRequest['tile'][]) =>
      new Map(
        tiles.map((tile) => [tileKey(tile), {tile, metres: this.frame.metres, ...this.options}]),
      )
    this.wanted = requests(tiles)
    this.desiredHorizon = layers
    this.horizon = requests(outer)
    this.warm = requests(speculative)
    for (const key of this.staged.keys())
      if (!this.wanted.has(key) && !this.warm.has(key) && !this.horizon.has(key))
        this.staged.delete(key)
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
    this.showHorizon()
    this.pump()
  }

  private pump() {
    if (this.disposed) return
    clearTimeout(this.retry)
    let retryAt = Infinity
    const ready = [...this.wanted.keys()].every((key) => this.cache.has(key))
    const outerReady = [...this.horizon.keys()].every((key) => this.cache.has(key))
    const budget = this.moving ? 2 : 4
    const enqueue = (requests: Map<string, ChunkRequest>, limit: number) => {
      for (const [key, request] of requests) {
        if (this.pending.size >= limit) break
        if (this.cache.has(key) || this.pending.has(key) || this.staged.has(key)) continue
        const failedUntil = this.failed.get(key) ?? 0
        if (failedUntil > Date.now()) {
          retryAt = Math.min(retryAt, failedUntil)
          continue
        }
        this.pending.add(key)
        this.worker.postMessage(request)
      }
    }
    // Reserve a worker slot for the broad backdrop even during continuous
    // motion. Detail still has priority for the other slots.
    if (!ready) {
      enqueue(this.wanted, Math.max(1, budget - 1))
      enqueue(this.horizon, budget)
      enqueue(this.wanted, budget)
    } else {
      enqueue(this.horizon, budget)
      if (outerReady && !this.outgoing.size) enqueue(this.warm, 1)
    }
    if (Number.isFinite(retryAt)) {
      if (!ready) this.status(this.active.size ? 'degraded' : 'fallback')
      this.retry = setTimeout(() => this.pump(), Math.max(50, retryAt - Date.now()))
    }
  }

  private detachHorizon(key: string) {
    if (!this.horizonVisible.delete(key)) return
    const chunk = this.cache.get(key)
    if (!chunk) return
    const material = chunk.ground.material as THREE.Material
    material.clippingPlanes = null
    material.clipIntersection = false
    for (const batch of chunk.buildings) batch.visible = true
    if (!this.active.has(key) && !this.outgoing.has(key)) chunk.group.removeFromParent()
  }

  private clipInside(extent: TileExtent) {
    const x = (v: number) => (v - this.frame.x) * this.frame.metres
    const z = (v: number) => (v - this.frame.y) * this.frame.metres
    return [
      new THREE.Plane(new THREE.Vector3(-1, 0, 0), x(extent.minX)),
      new THREE.Plane(new THREE.Vector3(1, 0, 0), -x(extent.maxX)),
      new THREE.Plane(new THREE.Vector3(0, 0, -1), z(extent.minY)),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), -z(extent.maxY)),
    ]
  }

  private showHorizon() {
    if (!this.active.size) return
    const detail = [...this.active].map((key) => this.cache.get(key)!.data.tile)
    const inner = tileExtent(detail)
    const level = detail[0].z
    // Retain a complete previous backdrop until its replacement is available.
    // Only clip nested rectangles: no duplicate geometry across LOD rings.
    const available = (layer: Tile[]) =>
      layer[0].z < level && layer.every((tile) => this.cache.has(tileKey(tile)))
    const loaded = this.desiredHorizon.filter(available)
    const complete =
      loaded.length === this.desiredHorizon.length &&
      (!loaded.length || containsExtent(tileExtent(loaded[0]), inner))
    const candidates = [...loaded, ...(complete ? [] : this.visibleHorizon.filter(available))]
      .filter((layer) => containsExtent(tileExtent(layer), inner))
      .sort((a, b) => a[0].z - b[0].z)
    const broad = candidates[0]
    const middle =
      broad &&
      candidates
        .filter(
          (layer) =>
            layer[0].z > broad[0].z && containsExtent(tileExtent(broad), tileExtent(layer)),
        )
        .at(-1)
    const layers = broad ? (middle ? [broad, middle] : [broad]) : []
    const signature = JSON.stringify([inner, layers])
    if (signature === this.horizonSignature) return
    this.horizonSignature = signature
    const keep = new Set(layers.flat().map(tileKey))
    for (const key of this.horizonVisible) if (!keep.has(key)) this.detachHorizon(key)
    for (let i = 0; i < layers.length; i++) {
      const planes = this.clipInside(i + 1 < layers.length ? tileExtent(layers[i + 1]) : inner)
      for (const tile of layers[i]) {
        const key = tileKey(tile)
        const chunk = this.cache.get(key)!
        if (this.active.has(key) || this.outgoing.has(key)) continue
        const material = chunk.ground.material as THREE.Material
        material.clippingPlanes = planes
        material.clipIntersection = true
        for (const batch of chunk.buildings) batch.visible = false
        if (!this.horizonVisible.has(key)) this.root.add(chunk.group)
        this.horizonVisible.add(key)
      }
    }
    this.visibleHorizon = layers
    this.changed()
  }

  private create(data: ChunkData): Chunk {
    const size = this.frame.metres / 2 ** data.tile.z
    const geometry = new THREE.BufferGeometry()
    const positions = terrainPositions(data.heights, size, {tile: data.tile, frame: this.frame})
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(layout.uv, 2))
    geometry.setIndex(new THREE.BufferAttribute(layout.indices, 1))
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const drape = terrainDrapeSize(data.tile.z)
    const texture = new THREE.DataTexture(data.colors, drape, drape, THREE.RGBAFormat)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.needsUpdate = true
    const ground = new THREE.Mesh(
      geometry,
      new THREE.MeshLambertMaterial({map: texture, flatShading: true, side: THREE.DoubleSide}),
    )
    const fadeMode = {value: 0}
    installLodFade(ground.material, this.fade, fadeMode)
    const group = new THREE.Group()
    const buildingGroup = new THREE.Group()
    buildingGroup.position.set(
      (data.tile.x / 2 ** data.tile.z - this.frame.x) * this.frame.metres,
      0,
      (data.tile.y / 2 ** data.tile.z - this.frame.y) * this.frame.metres,
    )
    // Ground positions are already in the common site-local frame. Only
    // building instances need the old tile-local translation.
    group.add(ground, buildingGroup)
    const buildings: THREE.InstancedMesh[] = []
    const buildingBounds: THREE.Box3[] = []
    for (const roof of ['flat', 'gable'] as const) {
      const items = data.buildings.filter((building) => building.roof === roof)
      if (!items.length) continue
      const batch = new THREE.InstancedMesh(this.archetypes[roof], this.walls, items.length)
      const dummy = new THREE.Object3D()
      const color = new THREE.Color()
      for (const [i, b] of items.entries()) {
        // Keep the entire roof above its terrain patch, not just its centre.
        const {base, top} = buildingTerrainRange(data.heights, b)
        dummy.position.set(b.u * size, base, b.v * size)
        dummy.rotation.set(0, b.rotation, 0)
        dummy.scale.set(b.width * size, top - base, b.depth * size)
        dummy.updateMatrix()
        // The conservative roof envelope shares the rendered instance transform.
        const bounds = new THREE.Box3(
          new THREE.Vector3(-0.5, 0, -0.5),
          new THREE.Vector3(0.5, 1, 0.5),
        )
          .applyMatrix4(dummy.matrix)
          .translate(buildingGroup.position)
        buildingBounds.push(bounds)
        batch.setMatrixAt(i, dummy.matrix)
        batch.setColorAt(i, color.set(BUILDING_COLORS[b.color]))
      }
      batch.instanceMatrix.needsUpdate = true
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true
      batch.computeBoundingSphere()
      buildingGroup.add(batch)
      buildings.push(batch)
    }
    const min = new THREE.Vector2(buildingGroup.position.x, buildingGroup.position.z)
    const footprint = new THREE.Box2(min, min.clone().addScalar(size))
    return {data, positions, group, texture, ground, fadeMode, buildings, buildingBounds, footprint}
  }

  private commit() {
    if (this.disposed || this.outgoing.size || !this.wanted.size) return
    const complete = [...this.wanted.keys()].every((key) => this.cache.has(key))
    // First load: progressively reveal terrain as it arrives. Later zoom
    // transitions are atomic, keeping the previous LOD visible.
    if (!complete && this.active.size && [...this.active].some((key) => !this.wanted.has(key)))
      return
    const next = new Set([...this.wanted.keys()].filter((key) => this.cache.has(key)))
    if (!next.size) return
    if (next.size === this.active.size && [...next].every((key) => this.active.has(key))) return
    const oldLevel = this.cache.get(this.active.values().next().value ?? '')?.data.tile.z
    const newLevel = this.cache.get(next.values().next().value ?? '')?.data.tile.z
    const fade =
      complete &&
      oldLevel !== undefined &&
      oldLevel !== newLevel &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches
    if (fade) {
      this.outgoing = new Set(this.active)
      this.fade.value = 0
      this.fadeStart = performance.now()
      this.transitions++
      for (const key of this.outgoing) this.setFade(key, -1)
    } else {
      for (const key of this.active)
        if (!next.has(key)) this.cache.get(key)?.group.removeFromParent()
    }
    for (const key of next) {
      this.detachHorizon(key)
      if (!this.active.has(key)) this.root.add(this.cache.get(key)!.group)
      if (fade) this.setFade(key, 1)
    }
    this.active = next
    this.horizonSignature = ''
    this.checkSeams()
    this.evict()
    const degraded = [...next].some((key) => {
      const data = this.cache.get(key)!.data
      return !data.vectorReady || data.seamFallback
    })
    this.status(degraded ? 'degraded' : complete ? 'ready' : 'loading')
    this.changed()
  }

  /** Only on cover changes, never during camera movement or each frame. */
  private checkSeams() {
    this.seamMismatches = 0
    for (const key of this.active) {
      const chunk = this.cache.get(key)!
      const {x, y, z} = chunk.data.tile
      for (const direction of ['east', 'south'] as const) {
        const neighbor = tileKey({
          z,
          x: x + Number(direction === 'east'),
          y: y + Number(direction === 'south'),
        })
        if (!this.active.has(neighbor)) continue
        if (!terrainEdgeMatches(chunk.positions, this.cache.get(neighbor)!.positions, direction))
          this.seamMismatches++
      }
    }
  }

  private setFade(key: string, mode: number) {
    const chunk = this.cache.get(key)
    if (!chunk) return
    chunk.fadeMode.value = mode
    for (const batch of chunk.buildings) {
      batch.material = mode < 0 ? this.oldWalls : mode > 0 ? this.newWalls : this.walls
    }
  }

  /** Materialize at most one prepared chunk per frame, including during zoom.
   * Keep worker preparation independent of GPU upload. */
  advance(now: number): boolean {
    if (this.disposed) return false
    if (this.outgoing.size) {
      this.fade.value = fadeProgress(now - this.fadeStart)
      if (now - this.fadeStart >= LOD_FADE_MS) {
        for (const key of this.outgoing) {
          this.setFade(key, 0)
          this.cache.get(key)?.group.removeFromParent()
        }
        this.outgoing.clear()
        this.horizonSignature = ''
        for (const key of this.active) this.setFade(key, 0)
        this.evict()
      }
    }
    if (!this.outgoing.size) {
      // Prefer requested tiles over speculative work, even after a reversal.
      const key =
        [...this.wanted.keys()].find((key) => this.staged.has(key)) ??
        [...this.horizon.keys()].find((key) => this.staged.has(key)) ??
        [...this.warm.keys()].find((key) => this.staged.has(key))
      if (key !== undefined) {
        const data = this.staged.get(key)!
        this.staged.delete(key)
        this.cache.set(key, this.create(data))
      }
      this.commit()
      this.showHorizon()
      this.evict()
      this.pump()
    }
    return this.outgoing.size > 0 || this.staged.size > 0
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
    if (!this.active.has(id)) {
      // Prefer the nearest visible coarser ring.
      for (let z = level - 1; z >= 3; z--) {
        const outer = tileAt(wx, wy, z)
        const outerKey = tileKey(outer)
        if (!this.horizonVisible.has(outerKey)) continue
        return surfaceHeight(
          this.cache.get(outerKey)!.data.heights,
          wx * 2 ** z - outer.x,
          wy * 2 ** z - outer.y,
        )
      }
      return null
    }
    return surfaceHeight(
      this.cache.get(id)!.data.heights,
      wx * 2 ** level - tile.x,
      wy * 2 ** level - tile.y,
    )
  }

  /** Camera safety requires real DEM, not the flat fallback used for rendering.
   * Disabled terrain is an explicit flat world; missing enabled DEM is unknown. */
  cameraHeight(x: number, z: number): number | null {
    if (!this.options.demUrl) return 0
    const wx = this.frame.x + x / this.frame.metres
    const wy = this.frame.y + z / this.frame.metres
    if (wx < 0 || wx >= 1 || wy < 0 || wy >= 1) return null
    const activeLevel = this.cache.get(this.active.values().next().value ?? '')?.data.tile.z
    if (activeLevel !== undefined) {
      const tile = tileAt(wx, wy, activeLevel)
      const id = tileKey(tile)
      if (this.active.has(id) && this.cache.get(id)?.data.elevationReady) return this.height(x, z)
    }
    // Real DEM from another resident level is still usable during a handoff.
    // Never treat a missing or synthetic flat tile as verified terrain.
    for (let level = 14; level >= 3; level--) {
      const tile = tileAt(wx, wy, level)
      const key = tileKey(tile)
      const data = this.cache.get(key)?.data ?? this.staged.get(key)
      if (!data?.elevationReady) continue
      return surfaceHeight(data.heights, wx * 2 ** level - tile.x, wy * 2 ** level - tile.y)
    }
    return null
  }

  /** Conservative ray/roof-envelope intersection over visible detailed tiles.
   * Outer terrain has no rendered buildings; never infer missing structures. */
  buildingBlocksSight(
    from: {x: number; y: number; z: number},
    to: {x: number; y: number; z: number},
  ) {
    const start = new THREE.Vector3(from.x, from.y, from.z)
    const direction = new THREE.Vector3(to.x, to.y, to.z).sub(start)
    const distance = direction.length()
    if (distance < 1) return false
    const ray = new THREE.Ray(start, direction.normalize())
    const extent = new THREE.Box2().setFromPoints([
      new THREE.Vector2(from.x, from.z),
      new THREE.Vector2(to.x, to.z),
    ])
    const point = new THREE.Vector3()
    for (const key of this.active) {
      const chunk = this.cache.get(key)
      if (!chunk || !chunk.footprint.intersectsBox(extent)) continue
      for (const bounds of chunk.buildingBounds) {
        if (bounds.containsPoint(start)) return true
        const hit = ray.intersectBox(bounds, point)
        if (hit && start.distanceTo(hit) < distance - 1) return true
      }
    }
    return false
  }

  /** Replay and packet-follow shots require a fully committed cover. */
  cameraReady(x: number, z: number, zoom: number) {
    const tiles = cover(
      this.frame.x + x / this.frame.metres,
      this.frame.y + z / this.frame.metres,
      zoom,
      this.level,
    )
    return (
      tiles.length === this.wanted.size &&
      tiles.every((tile) => this.wanted.has(tileKey(tile))) &&
      this.wanted.size > 0 &&
      !this.outgoing.size &&
      [...this.wanted.keys()].every(
        (key) =>
          this.active.has(key) &&
          (!this.options.demUrl || this.cache.get(key)?.data.elevationReady),
      )
    )
  }

  /** Traffic can use a retained coarser tile after zooming in. No requests
   * are made and no additional terrain meshes are allocated. */
  trafficHeight(x: number, z: number): number | null {
    const active = this.height(x, z)
    if (active !== null) return active
    const wx = this.frame.x + x / this.frame.metres
    const wy = this.frame.y + z / this.frame.metres
    if (wx < 0 || wx >= 1 || wy < 0 || wy >= 1) return null
    // Prefer the most detailed available real DEM sample.
    for (let level = 14; level >= 3; level--) {
      const tile = tileAt(wx, wy, level)
      const data = this.cache.get(tileKey(tile))?.data
      if (!data?.elevationReady) continue
      return surfaceHeight(data.heights, wx * 2 ** level - tile.x, wy * 2 ** level - tile.y)
    }
    return null
  }

  stats() {
    const chunks = [...this.active].map((key) => this.cache.get(key)!)
    return {
      chunks: chunks.length,
      horizonChunks: this.horizonVisible.size,
      horizonLevels: this.visibleHorizon.map((layer) => layer[0].z).join(','),
      transitions: this.transitions,
      seamMismatches: this.seamMismatches,
      seamFallbacks: chunks.filter((chunk) => chunk.data.seamFallback).length,
      fading: this.outgoing.size > 0,
      staged: this.staged.size,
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
      if (this.cache.size + this.staged.size <= MAX_CACHE) break
      if (
        this.active.has(key) ||
        this.wanted.has(key) ||
        this.outgoing.has(key) ||
        this.horizonVisible.has(key) ||
        this.horizon.has(key)
      )
        continue
      this.cache.delete(key)
      this.release(chunk)
    }
    // In a rapid third-cover request during a fade, both visible covers
    // are pinned. Drop unmaterialized results rather than exceed the budget.
    for (const key of this.staged.keys()) {
      if (this.cache.size + this.staged.size <= MAX_CACHE) break
      this.staged.delete(key)
    }
    for (const [key, until] of this.failed) {
      if (
        (!this.wanted.has(key) && !this.warm.has(key) && !this.horizon.has(key)) ||
        until < Date.now() - 60000
      )
        this.failed.delete(key)
    }
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.retry)
    this.worker.terminate()
    for (const chunk of this.cache.values()) this.release(chunk)
    this.cache.clear()
    this.pending.clear()
    this.staged.clear()
    this.warm.clear()
    this.horizon.clear()
    this.horizonVisible.clear()
    this.outgoing.clear()
    this.root.removeFromParent()
    for (const geometry of Object.values(this.archetypes)) geometry.dispose()
    this.walls.dispose()
    this.oldWalls.dispose()
    this.newWalls.dispose()
  }
}
