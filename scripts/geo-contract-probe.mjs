// Run with Bun from the repository root. This experiment targets the installed
// browser module directly, with the terrain settings of GeographicWorld.
import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {PNG} from 'pngjs'
import {file, serve} from 'bun'
import {zoomForSiteRadius} from '../src/engine/geo/geographic.ts'

const output = process.argv[2] ?? 'ui-artifacts/geo-contract'
const version = (await file('node_modules/three-map-terrain/package.json').json()).version
assert.equal(version, '3.5.7')
const site = {lat: 57.7826, lon: 14.1618, radiusKm: 35}
const zoom = zoomForSiteRadius(site.radiusKm, site.lat)
const heightM = 123.5
// A known fractional height across every pixel isolates decoder, vertical scale
// and skirt depth from terrain interpolation. The rod is a synthetic 20 m ruler.
const png = new PNG({width: 256, height: 256})
const value = heightM + 32768
for (let i = 0; i < png.data.length; i += 4) {
  png.data[i] = Math.floor(value / 256)
  png.data[i + 1] = Math.floor(value % 256)
  png.data[i + 2] = (value % 1) * 256
  png.data[i + 3] = 255
}
const tile = PNG.sync.write(png)
const modules = {
  '/lib.mjs': 'node_modules/three-map-terrain/dist/index.mjs',
  '/three.module.js': 'node_modules/three/build/three.module.js',
  '/three.core.js': 'node_modules/three/build/three.core.js',
}
const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#20313c;color:white;font:16px sans-serif}
p{position:absolute;left:1em;top:.5em;margin:0}canvas{display:block}
</style><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>
<p></p>`
let phase = 'init'
const server = serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (path === '/') return new Response(html, {headers: {'Content-Type': 'text/html'}})
    if (Object.hasOwn(modules, path))
      return new Response(file(modules[path]), {headers: {'Content-Type': 'text/javascript'}})
    if (!/^\/elevation\/\d+\/\d+\/\d+\.png$/.test(path)) return new Response(null, {status: 404})
    if (phase === 'outage') return new Response(null, {status: 503})
    if (phase === 'cancel') {
      // Keep this request in flight until the caller removes its tile.
      await new Promise((resolve) => {
        const timeout = setTimeout(resolve, 10000)
        req.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timeout)
            resolve()
          },
          {once: true},
        )
      })
    }
    return new Response(tile, {headers: {'Content-Type': 'image/png', 'Cache-Control': 'no-store'}})
  },
})
let browser
try {
  await mkdir(output, {recursive: true})
  browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({viewport: {width: 640, height: 360}, deviceScaleFactor: 1})
  const trace = []
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  function record(event, url, detail) {
    const path = new URL(url).pathname
    if (path.startsWith('/elevation/')) trace.push({phase, event, tile: path.slice(11, -4), detail})
  }
  page.on('request', (r) => record('request', r.url()))
  page.on('response', (r) => record('response', r.url(), r.status()))
  page.on('requestfailed', (r) => record('failed', r.url(), r.failure()?.errorText))
  await page.goto(server.url.href)
  const probe = await page.evaluateHandle(
    async ({site, zoom}) => {
      const {Map, Utils} = await import('/lib.mjs')
      const THREE = await import('three')
      const map = new Map({
        location: site,
        elevation: {url: '/elevation/{z}/{x}/{y}.png', encoding: 'terrarium', maxZoom: 15},
        source: {api: 'none'},
        options: {
          zoom,
          nTiles: 3,
          tileSize: 600,
          tileSegments: 64,
          exaggeration: 3,
          skirt: 150,
          baseAltitude: 0,
        },
        material: {
          create: ({tile}) =>
            new THREE.MeshBasicMaterial({color: (tile.x + tile.y) % 2 ? '#789b88' : '#688979'}),
        },
      })
      await map.init()
      await map.whenReady()
      const ground = map.getTerrainPositionSync(site, {loadTile: false})
      const target = new THREE.Vector3(ground.x, ground.y, ground.z)
      const metersPerUnit = Utils.tileWidth(site.lat, zoom) / map.options.tileSize
      const scene = new THREE.Scene()
      scene.background = new THREE.Color('#20313c')
      scene.add(map.terrain)
      const ruler = new THREE.Mesh(
        new THREE.CylinderGeometry(0.7 / metersPerUnit, 0.7 / metersPerUnit, 20 / metersPerUnit, 8),
        new THREE.MeshBasicMaterial({color: '#fff39a'}),
      )
      ruler.rotation.x = Math.PI / 2
      ruler.position.copy(target)
      ruler.position.z += 10 / metersPerUnit
      scene.add(ruler)
      const renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: true})
      renderer.setSize(640, 360)
      document.body.append(renderer.domElement)
      const camera = new THREE.PerspectiveCamera(
        48,
        640 / 360,
        0.1 / metersPerUnit,
        200000 / metersPerUnit,
      )
      camera.up.set(0, 0, 1)
      map.focus = camera.position
      const first = Object.values(map.tileCache)[0]
      const skirt = first.mesh.getObjectByName('skirt').geometry.getAttribute('position')
      let lowest = Infinity
      for (let i = 0; i < skirt.count; i++) lowest = Math.min(lowest, skirt.getZ(i))
      const detail = new Map({location: site, options: {zoom: 15, tileSize: 600, exaggeration: 3}})
      detail.alignTo(map)
      const native = detail.getPosition(
        {...site, alt: ground.z / map.options.zScale},
        {loadTile: false},
      )
      const aligned = detail.terrain.localToWorld(new THREE.Vector3(native.x, native.y, native.z))
      const alignmentErrorMeters = aligned.sub(target).multiplyScalar(metersPerUnit).toArray()
      detail.clean()
      return {
        info: {
          metersPerUnit,
          alignmentErrorMeters,
          cancelTile: [zoom, map.grid.maxX + 1, map.grid.minY].join('/'),
          zScale: map.options.zScale,
          libraryGround: ground,
          decodedHeightM: ground.z / map.options.zScale,
          skirtDepthM: (ground.z - lowest) / map.options.zScale,
        },
        pose(label, offset) {
          camera.position.copy(target).add(new THREE.Vector3(...offset).divideScalar(metersPerUnit))
          camera.lookAt(target)
          document.querySelector('p').textContent = 'GEO-01 · ' + label + ' · synthetic 20 m rod'
          renderer.render(scene, camera)
          const tiles = Object.values(map.tileCache)
            .filter((t) => t.loaded)
            .map((t) => t.key())
            .sort()
          let meshes = 0
          let meshTriangles = 0
          map.terrain.traverse((o) => {
            if (o.isMesh) {
              meshes++
              meshTriangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3
            }
          })
          return {
            libraryCamera: camera.position.toArray(),
            meshes,
            meshTriangles,
            tiles,
            drawCalls: renderer.info.render.calls,
            trianglesDrawn: renderer.info.render.triangles,
          }
        },
        async outage() {
          const failedMap = new Map({
            location: site,
            source: {api: 'none'},
            elevation: {url: '/elevation/{z}/{x}/{y}.png', encoding: 'terrarium'},
            options: {zoom, nTiles: 1},
          })
          await failedMap.init()
          await failedMap.whenReady()
          const state = {
            ready: failedMap.ready,
            loaded: Object.values(failedMap.tileCache).filter((t) => t.loaded).length,
            meshes: failedMap.terrain.children.length,
            ground: failedMap.getTerrainPositionSync(site, {loadTile: false}) ?? null,
          }
          failedMap.clean()
          return state
        },
        startLoad() {
          this.pending = map.addTileSegment(map.grid.maxX + 1, map.grid.minY)
        },
        async cancel() {
          const removed = map.removeTileSegment(map.grid.maxX + 1, map.grid.minY)
          await this.pending
          map.clean()
          renderer.dispose()
          ruler.geometry.dispose()
          ruler.material.dispose()
          return {
            removed,
            remainingTiles: Object.keys(map.tileCache).length,
            remainingChildren: map.terrain.children.length,
          }
        },
      }
    },
    {site, zoom},
  )
  const info = await probe.evaluate((p) => p.info)
  assert.ok(Math.abs(info.decodedHeightM - heightM) < 0.001)
  assert.ok(Math.abs(info.skirtDepthM - 150) < 0.001)
  const poses = []
  for (const [label, offset] of [
    ['regional', [28000, -38000, 27500]],
    ['station-context', [1000, -1400, 800]],
    ['station-close', [32, -58, 30]],
  ]) {
    phase = label
    const result = await probe.evaluate((p, {label, offset}) => p.pose(label, offset), {
      label,
      offset,
    })
    assert.equal(result.tiles.length, 9)
    assert.ok(result.drawCalls > 0)
    await page.screenshot({path: join(output, label + '.jpg'), quality: 80})
    poses.push({label, offsetMeters: offset, ...result})
  }
  assert.ok(trace.filter((e) => e.event === 'request').every((e) => e.phase === 'init'))
  phase = 'outage'
  const outage = await probe.evaluate((p) => p.outage())
  assert.deepEqual(outage, {ready: true, loaded: 0, meshes: 0, ground: null})
  phase = 'cancel'
  const isPendingTile = (r) =>
    new URL(r.url()).pathname === '/elevation/' + info.cancelTile + '.png'
  const requested = page.waitForRequest(isPendingTile)
  const failed = page.waitForEvent('requestfailed', isPendingTile)
  await probe.evaluate((p) => p.startLoad())
  await requested
  const cancellation = await probe.evaluate((p) => p.cancel())
  assert.equal((await failed).failure()?.errorText, 'net::ERR_ABORTED')
  assert.deepEqual(cancellation, {removed: true, remainingTiles: 0, remainingChildren: 0})
  assert.deepEqual(errors, [])
  const evidence = {
    version,
    browser: browser.version(),
    site,
    zoom,
    knownHeightM: heightM,
    ...info,
    poses,
    cancellation,
    outage,
    trace,
  }
  await writeFile(join(output, 'measurements.json'), JSON.stringify(evidence, null, 2) + '\n')
  console.log('Verified terrain contract and saved three views to', output)
} finally {
  await browser?.close()
  await server.stop(true)
}
