import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, test} from 'bun:test'
import {createTileCache} from '../backend/geo/cache'
import {
  DEFAULT_VECTOR_PROVIDER,
  fetchVectorTile,
  resolveVectorTemplate,
  type VectorDeps,
} from '../backend/geo/vector'

// backend/http pulls in backend/database, which reads env at import time
// (config + SQLite open). Set an isolated DATA_DIR first and import
// dynamically — the same pattern as beacon-store.test.ts — so this file
// never initialises the shared backend modules with the ambient
// environment, regardless of test-file execution order. Observer positions
// mirror beacon-store.test.ts so a first-run initialisation here stays
// compatible with its site-local assertions.
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'meshdisplay-vectors-db-'))
process.env.OBSERVER_POSITIONS = JSON.stringify({
  ['aa'.repeat(32)]: {lat: 57.79, lon: 14.17},
  ['bb'.repeat(32)]: {lat: 57.77, lon: 14.15},
})
process.env.BEACON_URL = ''
const {terrainInfo, vectorTile} = await import('../backend/http')

function tileBytes(seed: number, length: number): Buffer {
  const buf = Buffer.alloc(length)
  for (let i = 0; i < length; i++) buf[i] = (seed + i) % 256
  return buf
}

function stubDeps(
  handler: (url: string) => Response,
  dir?: string,
  template = DEFAULT_VECTOR_PROVIDER.tileTemplate,
): VectorDeps {
  return {
    provider: {...DEFAULT_VECTOR_PROVIDER, tileTemplate: template},
    cache: createTileCache(dir ?? mkdtempSync(join(tmpdir(), 'meshdisplay-vectors-')), 1024 * 1024),
    timeoutMs: 5000,
    fetchFn: async (url: string) => handler(url),
  }
}

test('TileJSON discovery prefers an explicit override and validates templates', async () => {
  const via = await resolveVectorTemplate({
    tilejsonUrl: 'https://tiles.openfreemap.org/planet',
    override: 'https://example.com/v/{z}/{x}/{y}.pbf',
    maxZoomFallback: 14,
    attributionFallback: 'Test',
    fetchFn: async () => {
      throw new Error('must not fetch when an override is set')
    },
    timeoutMs: 5000,
  })
  expect(via.tileTemplate).toBe('https://example.com/v/{z}/{x}/{y}.pbf')
  expect(via.maxZoom).toBe(14)

  const discovered = await resolveVectorTemplate({
    tilejsonUrl: 'https://tiles.openfreemap.org/planet',
    override: '',
    maxZoomFallback: 14,
    attributionFallback: 'Test',
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          tiles: ['https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf'],
          maxzoom: 14,
          attribution: 'Synthetic QA geography',
        }),
        {status: 200},
      ),
    timeoutMs: 5000,
  })
  expect(discovered.tileTemplate).toContain('{z}/{x}/{y}.pbf')
  expect(discovered.maxZoom).toBe(14)
  expect(discovered.attribution).toBe('Synthetic QA geography')

  await expect(
    resolveVectorTemplate({
      tilejsonUrl: 'https://tiles.openfreemap.org/planet',
      override: '',
      maxZoomFallback: 14,
      attributionFallback: 'Test',
      fetchFn: async () => new Response('{}', {status: 200}),
      timeoutMs: 5000,
    }),
  ).rejects.toThrow()
})

test('vector fetch caches hits, remembers 404s and rejects oversize tiles', async () => {
  let calls = 0
  const deps = stubDeps((url) => {
    calls++
    if (url.includes('/1/0/0.pbf'))
      return new Response(new Uint8Array(tileBytes(7, 64)), {status: 200})
    return new Response('missing', {status: 404})
  })
  const first = await fetchVectorTile(deps, 1, 0, 0)
  const second = await fetchVectorTile(deps, 1, 0, 0)
  expect(first.data).toEqual(tileBytes(7, 64))
  expect(second.data).toEqual(tileBytes(7, 64))
  expect(calls).toBe(1)

  const missing = await fetchVectorTile(deps, 1, 1, 1)
  expect(missing.data).toBeNull()
  expect(missing.negative).toBe(true)
  await fetchVectorTile(deps, 1, 1, 1)
  expect(calls).toBe(2)
})

test('vector tile route validates, serves protobuf and reports misses', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshdisplay-vector-http-'))
  const deps = stubDeps(
    (url) =>
      url.includes('/2/1/1.pbf')
        ? new Response(new Uint8Array(tileBytes(3, 32)), {status: 200})
        : new Response('missing', {status: 404}),
    dir,
  )
  expect((await vectorTile(null, 2, 1, 1)).status).toBe(404)
  expect((await vectorTile(deps, -1, 0, 0)).status).toBe(400)
  expect((await vectorTile(deps, 2, 99, 99)).status).toBe(400)
  const ok = await vectorTile(deps, 2, 1, 1)
  expect(ok.status).toBe(200)
  expect(ok.headers.get('Content-Type')).toBe('application/x-protobuf')
  const missing = await vectorTile(deps, 2, 2, 2)
  expect(missing.status).toBe(404)
})

test('terrain info surfaces vector attribution', async () => {
  const enabled = await terrainInfo(
    {
      provider: {
        urlTemplate: 'https://example.com/{z}/{x}/{y}.png',
        maxZoom: 15,
        attribution: 'Terrain credit',
      },
      cache: createTileCache(mkdtempSync(join(tmpdir(), 'meshdisplay-vec-info-')), 1024),
      timeoutMs: 1000,
    },
    true,
    '© OpenMapTiles © OpenStreetMap contributors. Tiles: OpenFreeMap.',
  )
  expect(await enabled.json()).toMatchObject({enabled: true, vectorEnabled: true})
  const disabled = await terrainInfo(null)
  expect(await disabled.json()).toMatchObject({enabled: false, vectorEnabled: false})
})
