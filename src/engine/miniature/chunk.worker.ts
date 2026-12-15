import {VectorTile} from '@mapbox/vector-tile'
import {PbfReader} from 'pbf'
import {
  DRAPE,
  GRID,
  MAX_BUILDINGS,
  clamp,
  geographic,
  meshLayout,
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
    16,
  )
}

async function heightsFor(request: ChunkRequest) {
  const heights = new Float32Array((GRID + 1) ** 2)
  if (!request.demUrl) return heights
  const s = await source(request.demUrl)
  const parent = parentTile(request.tile, s.maxzoom)
  if (parent.tile.z < s.minzoom) throw new Error('DEM coverage unavailable at this level')
  const image = await demImage(s, parent.tile)
  for (let y = 0; y <= GRID; y++) {
    const wy = (request.tile.y + y / GRID) / 2 ** request.tile.z
    const lat = geographic(0, wy)[1]
    const verticalScale = request.metres / (40075016.686 * Math.cos((lat * Math.PI) / 180))
    for (let x = 0; x <= GRID; x++) {
      heights[y * (GRID + 1) + x] =
        sampleDem(
          image.data,
          image.width,
          image.height,
          parent.u + (x / GRID) * parent.scale,
          parent.v + (y / GRID) * parent.scale,
        ) *
        request.exaggeration *
        verticalScale
    }
  }
  return heights
}

async function landscape(request: ChunkRequest) {
  const canvas = new OffscreenCanvas(DRAPE, DRAPE)
  const ctx = canvas.getContext('2d', {willReadFrequently: true})
  if (!ctx) throw new Error('Landscape rasterization unavailable')
  ctx.fillStyle = '#a5be82'
  ctx.fillRect(0, 0, DRAPE, DRAPE)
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
        x: ((p.x / extent - parent.u) / parent.scale) * DRAPE,
        y: ((p.y / extent - parent.v) / parent.scale) * DRAPE,
      })
      // Landcover and roads are painted only once, on a small CPU bitmap.
      // No full-resolution GPU terrain drapes, vector buckets or symbol collisions.
      const paint = (
        layer: string,
        color: string,
        accept: (p: Record<string, unknown>) => boolean,
        line = false,
      ) => {
        const source = vt.layers[layer]
        if (!source) return
        ctx.fillStyle = color
        ctx.strokeStyle = color
        ctx.lineWidth = line ? 1.5 : 1
        ctx.lineJoin = 'round'
        ctx.lineCap = 'round'
        // Bound worst-case work on pathological downtown tiles.
        for (let i = 0; i < Math.min(source.length, 8000); i++) {
          const f = source.feature(i)
          if (!accept(f.properties) || (line ? f.type !== 2 : f.type !== 3)) continue
          ctx.beginPath()
          for (const ring of f.loadGeometry()) {
            for (const [index, p] of ring.entries()) {
              const q = transform(p, f.extent)
              if (index === 0) ctx.moveTo(q.x, q.y)
              else ctx.lineTo(q.x, q.y)
            }
            if (!line) ctx.closePath()
          }
          if (line) ctx.stroke()
          else ctx.fill('evenodd')
          if (layer === 'building' && request.tile.z >= 13 && buildings.length < MAX_BUILDINGS) {
            const bbox = f.bbox()
            const a = transform({x: bbox[0], y: bbox[1]}, f.extent)
            const b = transform({x: bbox[2], y: bbox[3]}, f.extent)
            const u = (a.x + b.x) / 2 / DRAPE
            const v = (a.y + b.y) / 2 / DRAPE
            // A feature belongs to the chunk containing its centre, not every
            // clipped fragment. Ignore slivers and absurdly large footprints.
            const width = (b.x - a.x) / DRAPE
            const depth = (b.y - a.y) / DRAPE
            if (
              u >= 0 &&
              u < 1 &&
              v >= 0 &&
              v < 1 &&
              width > 0.001 &&
              depth > 0.001 &&
              width < 0.15 &&
              depth < 0.15
            ) {
              buildings.push({
                u,
                v,
                width,
                depth,
                height: clamp(Number(f.properties.render_height) || 8, 3, 100),
              })
            }
          }
        }
      }
      paint('landcover', '#6f8e5c', (p) => p.class === 'wood' || p.class === 'forest')
      paint('landuse', '#c4b8a0', (p) =>
        ['residential', 'industrial', 'commercial', 'retail'].includes(String(p.class)),
      )
      paint('water', '#4489a8', () => true)
      paint(
        'transportation',
        '#eee3c5',
        (p) =>
          ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential'].includes(
            String(p.class),
          ),
        true,
      )
      paint('building', '#b5a58d', () => true)
      vectorReady = true
    } catch {
      // Ground remains available even when the optional vector provider fails.
      vectorReady = false
    }
  }
  return {colors: new Uint8Array(ctx.getImageData(0, 0, DRAPE, DRAPE).data), buildings, vectorReady}
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ChunkRequest>) => void) | null
  postMessage: (data: unknown, transfer?: Transferable[]) => void
}

scope.onmessage = async ({data: request}) => {
  const key = tileKey(request.tile)
  try {
    const [heights, ground] = await Promise.all([heightsFor(request), landscape(request)])
    const {positions} = meshLayout(heights, request.metres / 2 ** request.tile.z)
    const data: ChunkData = {
      tile: request.tile,
      positions,
      heights,
      ...ground,
      elevationReady: !!request.demUrl,
    }
    scope.postMessage({key, data}, [positions.buffer, heights.buffer, ground.colors.buffer])
  } catch (error) {
    scope.postMessage({key, error: error instanceof Error ? error.message : String(error)})
  }
}
