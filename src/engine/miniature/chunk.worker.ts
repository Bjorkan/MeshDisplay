import {VectorTile} from '@mapbox/vector-tile'
import {PbfReader} from 'pbf'
import {
  nonOverlappingBuildings,
  outerRings,
  quantizePalette,
  retroBuilding,
  retroElevation,
  RETRO_PALETTE,
} from './retro'
import {
  DRAPE,
  terrainDrapeSize,
  GRID,
  buildingBudget,
  clamp,
  geographic,
  demSampleLocation,
  parentTile,
  sampleDem,
  tileKey,
  tileUrl,
  type ChunkData,
  type ChunkRequest,
  type Tile,
  type Building,
} from './geometry'

type Source = {template: string; minzoom: number; maxzoom: number; scheme: string}
const metadata = new Map<string, Promise<Source>>()
const raw = new Map<string, Promise<ArrayBuffer>>()
const dem = new Map<string, Promise<ImageData>>()

function cached<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  create: () => Promise<T>,
  limit: number,
) {
  const old = cache.get(key)
  if (old) {
    cache.delete(key)
    cache.set(key, old)
    return old
  }
  const result = create().catch((error: unknown) => {
    if (cache.get(key) === result) cache.delete(key)
    throw error
  })
  cache.set(key, result)
  while (cache.size > limit) cache.delete(cache.keys().next().value!)
  return result
}

async function response(url: string) {
  const r = await fetch(url, {signal: AbortSignal.timeout(12000)})
  if (!r.ok) throw new Error('Tile request failed: ' + r.status)
  return r
}

function source(url: string) {
  return cached(
    metadata,
    url,
    async () => {
      const r = await response(url)
      const json = (await r.json()) as {
        tiles?: string[]
        minzoom?: number
        maxzoom?: number
        scheme?: string
      }
      const template = json.tiles?.[0]
      if (!template) throw new Error('TileJSON has no tile template')
      // URL encodes braces in some URL components; keep the template tokens.
      const absolute = new URL(template, r.url || url).href
        .replaceAll('%7B', '{')
        .replaceAll('%7D', '}')
      return {
        template: absolute,
        minzoom: clamp(Math.floor(json.minzoom ?? 0), 0, 22),
        maxzoom: clamp(Math.floor(json.maxzoom ?? 14), 0, 22),
        scheme: json.scheme ?? 'xyz',
      }
    },
    4,
  )
}

function rawTile(s: Source, tile: Tile) {
  const url = tileUrl(s.template, tile, s.scheme)
  return cached(raw, url, async () => (await response(url)).arrayBuffer(), 24)
}

async function demImage(s: Source, tile: Tile) {
  const url = tileUrl(s.template, tile, s.scheme)
  return cached(
    dem,
    url,
    async () => {
      const bitmap = await createImageBitmap(await (await response(url)).blob(), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      })
      try {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext('2d', {willReadFrequently: true})
        if (!context) throw new Error('DEM decoding unavailable')
        context.drawImage(bitmap, 0, 0)
        return context.getImageData(0, 0, bitmap.width, bitmap.height)
      } finally {
        bitmap.close()
      }
    },
    36,
  )
}

async function heightsFor(request: ChunkRequest) {
  const heights = new Float32Array((GRID + 1) ** 2)
  if (!request.demUrl) return {heights, seamFallback: false}
  const s = await source(request.demUrl)
  const parent = parentTile(request.tile, s.maxzoom)
  if (parent.tile.z < s.minzoom) throw new Error('DEM coverage unavailable at this level')
  const image = await demImage(s, parent.tile)
  const images = new Map<string, ImageData>([[tileKey(parent.tile), image]])
  // At most the current source tile and its east/south/corner neighbours.
  // Overzoomed interior edges need no additional tile requests. The shared
  // worker LRU reuses these images for adjacent chunks.
  const neighbors = new Map<string, Tile>()
  for (const x of [0, GRID]) {
    for (const y of [0, GRID]) {
      const location = demSampleLocation(request.tile, s.maxzoom, x, y)
      const key = tileKey(location.tile)
      if (!images.has(key)) neighbors.set(key, location.tile)
    }
  }
  let seamFallback = false
  await Promise.all(
    [...neighbors].map(async ([key, tile]) => {
      try {
        images.set(key, await demImage(s, tile))
      } catch {
        // Preserve coverage at a provider boundary/outage. There cannot be a
        // guaranteed shared edge with an unavailable owner; report it.
        seamFallback = true
      }
    }),
  )
  for (let y = 0; y <= GRID; y++) {
    const wy = (request.tile.y * GRID + y) / (GRID * 2 ** request.tile.z)
    const lat = geographic(0, wy)[1]
    const verticalScale = request.metres / (40075016.686 * Math.cos((lat * Math.PI) / 180))
    for (let x = 0; x <= GRID; x++) {
      const location = demSampleLocation(request.tile, s.maxzoom, x, y)
      const owner = images.get(tileKey(location.tile))
      const dem = owner ?? image
      const u = owner ? location.u : parent.u + (x / GRID) * parent.scale
      const v = owner ? location.v : parent.v + (y / GRID) * parent.scale
      heights[y * (GRID + 1) + x] =
        retroElevation(sampleDem(dem.data, dem.width, dem.height, u, v), request.tile.z) *
        request.exaggeration *
        verticalScale
    }
  }
  return {heights, seamFallback}
}

async function landscape(request: ChunkRequest) {
  const drape = terrainDrapeSize(request.tile.z)
  const canvas = new OffscreenCanvas(drape, drape)
  const ctx = canvas.getContext('2d', {willReadFrequently: true})
  if (!ctx) throw new Error('Landscape rasterization unavailable')
  ctx.fillStyle = RETRO_PALETTE.ground
  ctx.fillRect(0, 0, drape, drape)
  const buildings: Building[] = []
  let vectorReady = !request.vectorUrl
  if (request.vectorUrl) {
    try {
      const s = await source(request.vectorUrl)
      const parent = parentTile(request.tile, s.maxzoom)
      if (parent.tile.z < s.minzoom) throw new Error('Vector coverage unavailable')
      const data = await rawTile(s, parent.tile)
      const vt = new VectorTile(new PbfReader(data))
      const transform = (p: {x: number; y: number}, extent: number) => ({
        x: ((p.x / extent - parent.u) / parent.scale) * drape,
        y: ((p.y / extent - parent.v) / parent.scale) * drape,
      })
      // Landcover and roads are painted only once, on a small CPU bitmap.
      // No full-resolution GPU terrain drapes, vector buckets or symbol collisions.
      const paint = (
        layer: string,
        color: string,
        accept: (p: Record<string, unknown>) => boolean,
        lineWidth = 0,
      ) => {
        const source = vt.layers[layer]
        if (!source) return
        ctx.fillStyle = color
        ctx.strokeStyle = color
        const line = lineWidth > 0
        ctx.lineWidth = ((lineWidth || 1) * drape) / DRAPE
        ctx.lineJoin = 'round'
        ctx.lineCap = 'round'
        // Bound worst-case work on pathological downtown tiles.
        for (let i = 0; i < Math.min(source.length, 8000); i++) {
          const f = source.feature(i)
          if (!accept(f.properties) || (line ? f.type !== 2 : f.type !== 3)) continue
          ctx.beginPath()
          const rings = f.loadGeometry()
          for (const ring of rings) {
            for (const [index, p] of ring.entries()) {
              const q = transform(p, f.extent)
              if (index === 0) ctx.moveTo(q.x, q.y)
              else ctx.lineTo(q.x, q.y)
            }
            if (!line) ctx.closePath()
          }
          if (line) ctx.stroke()
          else ctx.fill('evenodd')
          if (layer === 'building' && request.tile.z >= 13) {
            const footprint = rings.map((ring) =>
              ring.map((point) => {
                const p = transform(point, f.extent)
                return {x: p.x / drape, y: p.y / drape}
              }),
            )
            for (const ring of outerRings(footprint)) {
              const building = retroBuilding(
                [ring],
                request.metres / 2 ** request.tile.z,
                f.properties,
              )
              if (building) buildings.push(building)
            }
          }
        }
      }
      const palette = RETRO_PALETTE
      paint('landcover', palette.meadow, (p) => ['grass', 'farmland'].includes(String(p.class)))
      paint('landcover', palette.woodland, (p) => p.class === 'wood' || p.class === 'forest')
      paint('landuse', palette.settlement, (p) =>
        ['residential', 'commercial', 'retail'].includes(String(p.class)),
      )
      paint('landuse', palette.industry, (p) => p.class === 'industrial')
      paint('park', palette.park, () => true)
      // Broad settlement areas stay legible: footprints become 3D houses at
      // city LOD, so avoid painting thousands of tiny dark marks under them.
      if (request.tile.z < 13) paint('building', palette.footprint, () => true)
      else paint('building', palette.footprint, () => true)
      paint('water', palette.water, () => true)
      paint(
        'transportation',
        palette.road,
        (p) => ['tertiary', 'residential'].includes(String(p.class)),
        1.1,
      )
      paint(
        'transportation',
        palette.mainRoad,
        (p) => ['motorway', 'trunk', 'primary', 'secondary'].includes(String(p.class)),
        1.8,
      )
      vectorReady = true
    } catch {
      // Ground remains available even when the optional vector provider fails.
      vectorReady = false
    }
  }
  return {
    colors: quantizePalette(ctx.getImageData(0, 0, drape, drape).data),
    buildings: nonOverlappingBuildings(buildings, buildingBudget(request.tile.z)),
    vectorReady,
  }
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ChunkRequest>) => void) | null
  postMessage: (data: unknown, transfer?: Transferable[]) => void
}

scope.onmessage = async ({data: request}) => {
  const key = tileKey(request.tile)
  try {
    const [{heights, seamFallback}, ground] = await Promise.all([
      heightsFor(request),
      landscape(request),
    ])
    const data: ChunkData = {
      tile: request.tile,
      heights,
      seamFallback,
      ...ground,
      elevationReady: !!request.demUrl,
    }
    scope.postMessage({key, data}, [heights.buffer, ground.colors.buffer])
  } catch (error) {
    scope.postMessage({key, error: error instanceof Error ? error.message : String(error)})
  }
}
