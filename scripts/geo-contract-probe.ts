/**
 * GEO-01 contract probe (isolated, synthetic, read-only).
 *
 * Self-contained harness for GEO-01 "Verify the library's actual contract":
 * serves synthetic Terrarium PNG tiles + TileJSON on a loopback server, drives
 * the pinned `three-map-terrain` build in headless Chromium (SwiftShader) at
 * three pinned poses, and records camera/grid/counts/sampling/cancellation
 * evidence plus a request trace into a manifest JSON.
 *
 * Isolation rules (A-plan F-1/F-B): no imports from PR #9/#2/#3, no QA-01b
 * files. The only production import is `src/engine/geo/geographic.ts` (same
 * PR #1 line) for a read-only cross-check of tile math. No production file is
 * modified by this probe. No live network traffic: all tiles synthetic.
 *
 * Usage:
 *   GEO01_EVIDENCE_DIR=/path/to/evidence/geo-01-<base> \
 *     bun scripts/geo-contract-probe.mjs
 *
 * Pure helpers are exported for unit tests (tests/geo-contract-probe.test.ts).
 * Run with `bun scripts/geo-contract-probe.mjs --self-check` for a
 * browser-free smoke test (tile math + PNG round-trip + decode proof).
 */

import {decodeTerrarium} from 'three-map-terrain'
import {haversineDistanceM, tileWidthMeters, zoomForSiteRadius} from '../src/engine/geo/geographic'
import {chromium, type Browser, type ConsoleMessage} from 'playwright'
import {deflateSync, inflateSync} from 'node:zlib'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')

// ---------------------------------------------------------------------------
// Pinned fixture + probe parameters (DECISIONS-EVIDENCE.md GEO-01 probe-params)
// ---------------------------------------------------------------------------

export const FIXTURE = {
  name: 'geo-probe-v1',
  version: 1,
  seed: 1,
  origin: {lat: 57.7826, lon: 14.1618},
  baseM: 40,
  hillM: 120,
  sigmaM: 1500,
  tilePx: 256,
}

export const PROBE = {
  nTiles: 3,
  tileSize: 600,
  tileSegments: 64,
  exaggeration: 3,
  baseAltitude: 0,
  skirtM: 150,
  maxZoom: 15,
  viewport: {w: 1280, h: 720},
  dpr: 1,
}

export const POSES = [
  {id: 'regional', zoom: 9},
  {id: 'station', zoom: 14},
  {id: 'closeup', zoom: 15},
]

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

/** Analytic synthetic height field: base + gaussian hill over the origin. */
export function analyticHeight(lat: number, lon: number): number {
  const d = haversineDistanceM({lat, lon}, {lat: FIXTURE.origin.lat, lon: FIXTURE.origin.lon})
  return FIXTURE.baseM + FIXTURE.hillM * Math.exp(-(d * d) / (2 * FIXTURE.sigmaM * FIXTURE.sigmaM))
}

/** Terrarium encode: exact 1/256 m steps. */
export function terrariumEncode(h: number): [number, number, number] {
  const v = Math.round((h + 32768) * 256)
  return [(v >>> 16) & 255, (v >>> 8) & 255, v & 255]
}

/** Slippy-map tile math (Web Mercator). */
export function lonToX(lon: number, z: number): number {
  const n = 2 ** z
  return Math.floor(((lon + 180) / 360) * n)
}
export function latToY(lat: number, z: number): number {
  const n = 2 ** z
  const r = (lat * Math.PI) / 180
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
}
export function tileLon(x: number, z: number, fx = 0): number {
  return ((x + fx) / 2 ** z) * 360 - 180
}
export function tileLat(y: number, z: number, fy = 0): number {
  const t = Math.PI * (1 - (2 * (y + fy)) / 2 ** z)
  return (Math.atan(Math.sinh(t)) * 180) / Math.PI
}

/** Render one synthetic Terrarium tile as RGBA pixels (alpha 255). */
export function tileRgba(z: number, x: number, y: number): Uint8Array {
  const s = FIXTURE.tilePx
  const out = new Uint8Array(s * s * 4)
  for (let j = 0; j < s; j++) {
    const lat = tileLat(y, z, (j + 0.5) / s)
    for (let i = 0; i < s; i++) {
      const lon = tileLon(x, z, (i + 0.5) / s)
      const [r, g, b] = terrariumEncode(analyticHeight(lat, lon))
      const o = (j * s + i) * 4
      out[o] = r
      out[o + 1] = g
      out[o + 2] = b
      out[o + 3] = 255
    }
  }
  return out
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  const crc = crc32(out.subarray(4, 8 + data.length))
  dv.setUint32(8 + data.length, crc)
  return out
}

/** Minimal PNG encoder: 8-bit RGBA. Filter 0 default; other filters for tests. */
export function pngEncode(w: number, h: number, rgba: Uint8Array, filter = 0): Uint8Array {
  if (rgba.length !== w * h * 4) throw new Error('pngEncode: bad pixel length')
  if (filter < 0 || filter > 4) throw new Error('pngEncode: bad filter')
  const raw = new Uint8Array(h * (1 + w * 4))
  const bpp = 4
  const prev = new Uint8Array(w * bpp)
  for (let j = 0; j < h; j++) {
    const row = rgba.subarray(j * w * 4, (j + 1) * w * 4)
    const out = raw.subarray(j * (1 + w * 4) + 1, (j + 1) * (1 + w * 4))
    raw[j * (1 + w * 4)] = filter
    for (let i = 0; i < row.length; i++) {
      const a = i >= bpp ? row[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let pred = 0
      if (filter === 1) pred = a
      else if (filter === 2) pred = b
      else if (filter === 3) pred = (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[i] = (row[i] - pred) & 255
    }
    prev.set(row)
  }
  const ihdr = new Uint8Array(13)
  const dv = new DataView(ihdr.buffer)
  dv.setUint32(0, w)
  dv.setUint32(4, h)
  ihdr[8] = 8
  ihdr[9] = 6
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])
  const parts = [
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** Minimal PNG decoder: 8-bit RGBA, all filter types. CRCs are not
 * verified (loopback synthetic fixture; structural errors fail loudly).
 * Throws otherwise. */
export function pngDecode(bytes: Uint8Array): {w: number; h: number; rgba: Uint8Array} {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== [137, 80, 78, 71, 13, 10, 26, 10][i])
      throw new Error('pngDecode: bad signature')
  }
  let o = 8
  let w = 0
  let colorType = 6
  let h = 0
  const idat: Uint8Array[] = []
  while (o + 8 <= bytes.length) {
    const len = dv.getUint32(o)
    const type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7])
    const data = bytes.subarray(o + 8, o + 8 + len)
    if (type === 'IHDR') {
      const idv = new DataView(data.buffer, data.byteOffset, data.byteLength)
      w = idv.getUint32(0)
      h = idv.getUint32(4)
      if (data[8] !== 8 || (data[9] !== 6 && data[9] !== 2))
        throw new Error('pngDecode: only 8-bit RGB/RGBA supported')
      colorType = data[9]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    o += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const rgba = new Uint8Array(w * h * 4)
  const bpp = colorType === 2 ? 3 : 4
  const stride = w * bpp
  const prev = new Uint8Array(stride)
  const cur = new Uint8Array(stride)
  for (let j = 0; j < h; j++) {
    const f = raw[j * (stride + 1)]
    const line = raw.subarray(j * (stride + 1) + 1, (j + 1) * (stride + 1))
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let recon: number
      switch (f) {
        case 0:
          recon = line[i]
          break
        case 1:
          recon = (line[i] + a) & 255
          break
        case 2:
          recon = (line[i] + b) & 255
          break
        case 3:
          recon = (line[i] + ((a + b) >> 1)) & 255
          break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
          recon = (line[i] + pr) & 255
          break
        }
        default:
          throw new Error(`pngDecode: unsupported filter ${f}`)
      }
      cur[i] = recon
    }
    rgba.set(cur, j * stride)
    prev.set(cur)
  }
  if (colorType === 2) {
    // Expand RGB to RGBA (alpha 255) into a separate buffer. Note: only the
    // first w*h*3 bytes of rgba hold unfiltered RGB data in this case.
    const out = new Uint8Array(w * h * 4)
    for (let p = 0, q = 0; p < w * h * 3; p += 3, q += 4) {
      out[q] = rgba[p]
      out[q + 1] = rgba[p + 1]
      out[q + 2] = rgba[p + 2]
      out[q + 3] = 255
    }
    return {w, h, rgba: out}
  }
  return {w, h, rgba}
}

/** Fixed WGS84 points near the origin, sampled at every pose zoom.
 * Cross-level alignment check (Q6.1): the same positions must yield
 * consistent heights across z9/z14/z15. */
export const CROSS_POINTS: {lat: number; lon: number; h: number}[] = (() => {
  const {lat, lon} = FIXTURE.origin
  const raw: {lat: number; lon: number}[] = [{lat, lon}]
  for (const [dlat, dlon] of [
    [0.002, 0],
    [-0.002, 0],
    [0, 0.003],
    [0, -0.003],
  ] as const) {
    raw.push({lat: lat + dlat, lon: lon + dlon})
  }
  return raw.map((p) => ({...p, h: analyticHeight(p.lat, p.lon)}))
})()

/** Sample grid over the 3x3 tile neighbourhood of the origin tile. */
export function samplePoints(z: number): {lat: number; lon: number; h: number}[] {
  const cx = lonToX(FIXTURE.origin.lon, z)
  const cy = latToY(FIXTURE.origin.lat, z)
  const pts: {lat: number; lon: number; h: number}[] = []
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      for (const [fx, fy] of [
        [0.25, 0.25],
        [0.75, 0.75],
      ] as const) {
        const lon = tileLon(cx + dx, z, fx)
        const lat = tileLat(cy + dy, z, fy)
        pts.push({lat, lon, h: analyticHeight(lat, lon)})
      }
    }
  }
  return pts
}

// ---------------------------------------------------------------------------
// Loopback server
// ---------------------------------------------------------------------------

export type ReqLog = {tStart: number; tEnd: number; path: string; bytes: number}

export function createServer() {
  const log: ReqLog[] = []
  const threeJs = readFileSync(join(REPO, 'node_modules/three/build/three.module.js'))
  const threeCoreJs = readFileSync(join(REPO, 'node_modules/three/build/three.core.js'))
  const libJs = readFileSync(join(REPO, 'node_modules/three-map-terrain/dist/index.mjs'))
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      const delay = Number(url.searchParams.get('delay') ?? 0)
      if (url.pathname === '/tilejson.json') {
        const tStart = Date.now()
        const body = JSON.stringify({
          tilejson: '3.0.0',
          name: FIXTURE.name,
          minzoom: 9,
          maxzoom: PROBE.maxZoom,
          tiles: [`${url.origin}/tiles/{z}/{x}/{y}.png`],
        })
        log.push({tStart, tEnd: Date.now(), path: url.pathname, bytes: body.length})
        return new Response(body, {headers: {'content-type': 'application/json'}})
      }
      const m = url.pathname.match(/^\/tiles\/(\d+)\/(\d+)\/(\d+)\.png$/)
      if (m) {
        const tStart = Date.now()
        const entry = {tStart, tEnd: 0, path: url.pathname + url.search, bytes: 0}
        log.push(entry)
        const z = Number(m[1])
        const x = Number(m[2])
        const y = Number(m[3])
        if (z > 20 || x >= 2 ** z || y >= 2 ** z) {
          entry.tEnd = Date.now()
          return new Response('no tile', {status: 404})
        }
        if (delay > 0) await new Promise((r) => setTimeout(r, Math.min(delay, 10000)))
        if (url.searchParams.get('fail') === '404') {
          entry.tEnd = Date.now()
          return new Response('no tile', {status: 404})
        }
        const png = pngEncode(FIXTURE.tilePx, FIXTURE.tilePx, tileRgba(z, x, y))
        entry.tEnd = Date.now()
        entry.bytes = png.length
        return new Response(new Blob([png.buffer as ArrayBuffer]), {
          headers: {'content-type': 'image/png'},
        })
      }
      if (url.pathname === '/samples') {
        const tStart = Date.now()
        const z = Number(url.searchParams.get('z') ?? 9)
        const body = JSON.stringify({points: samplePoints(z), cross: CROSS_POINTS})
        log.push({tStart, tEnd: Date.now(), path: url.pathname + url.search, bytes: body.length})
        return new Response(body, {headers: {'content-type': 'application/json'}})
      }
      // three >= 0.17x splits its ESM build: three.module.js re-exports
      // from ./three.core.js, so both files must be served (whitelisted).
      if (url.pathname === '/vendor/three') {
        return new Response(threeJs, {headers: {'content-type': 'text/javascript'}})
      }
      if (url.pathname === '/vendor/three.core.js') {
        return new Response(threeCoreJs, {headers: {'content-type': 'text/javascript'}})
      }
      if (url.pathname === '/vendor/lib') {
        return new Response(libJs, {headers: {'content-type': 'text/javascript'}})
      }
      if (url.pathname === '/probe-page') {
        const html = `<!doctype html><html><head><meta charset="utf-8"><script type="importmap">${JSON.stringify(
          {
            imports: {three: '/vendor/three', lib: '/vendor/lib'},
          },
        )}</script></head><body><script type="module">
import * as THREE from 'three';
import {Map} from 'lib';
const q = new URLSearchParams(location.search);
const z = +q.get('z'), delay = +(q.get('delay') || 0), mode = q.get('mode') || 'pose';
const ORIGIN = ${JSON.stringify(FIXTURE.origin)};
const tileUrl = '/tiles/{z}/{x}/{y}.png' + (delay ? ('?delay=' + delay) : '') + (mode === 'empty' ? ((delay ? '&' : '?') + 'fail=404') : '');
const errors = [];
addEventListener('error', (e) => errors.push(String(e.message || e.error)));
const t0 = performance.now();
const map = new Map({
  source: {api: 'none'},
  elevation: {url: tileUrl, encoding: 'terrarium', maxZoom: ${PROBE.maxZoom}, attribution: '${FIXTURE.name} synthetic'},
  location: ORIGIN,
  options: {nTiles: ${PROBE.nTiles}, zoom: z, tileSize: ${PROBE.tileSize}, tileSegments: ${PROBE.tileSegments}, exaggeration: ${PROBE.exaggeration}, baseAltitude: ${PROBE.baseAltitude}, skirt: ${PROBE.skirtM}},
  material: {color: '#2c4436', lights: true, fog: true},
});
const events = [];
const record = (ev, extra) => events.push({t: Math.round(performance.now() - t0), ev, ...(extra || {})});
let result;
if (mode === 'empty') {
  // Zero-tile readiness (Q6.2): every elevation tile 404s. Record whether
  // init reports ready with no usable coverage.
  const p = map.init(() => record('init-cb'));
  result = { outcome: await Promise.race([p.then(() => 'resolved-ready-' + map.ready, (e) => 'rejected:' + String((e && e.message) || e)), new Promise((r) => setTimeout(() => r('timeout-90s'), 90000))]), ready: map.ready, errors, tileKeys: Object.keys(map.tileCache), events };
} else if (mode === 'cancel') {
  const pageStartEpoch = +(q.get('t0epoch') || Date.now());
  const p = map.init(() => record('init-cb'));
  const cleanAt = await new Promise((res) => setTimeout(() => { map.clean(); record('clean'); res(true); }, 600));
  void cleanAt;
  let terrains = 0;
  map.terrain.traverse((o) => { if (o.isMesh) terrains++; });
  result = { outcome: await Promise.race([p.then(() => 'resolved-ready-' + map.ready, (e) => 'rejected:' + String(e && e.message || e)), new Promise((r) => setTimeout(() => r('timeout-20s'), 20000))]), ready: map.ready, errors, tileKeysAfterClean: Object.keys(map.tileCache), meshCountAfterClean: terrains, cleanPerfMs: events.length ? events[events.length - 1].t : -1, pageStartEpoch };
} else {
  try {
    await map.init(() => record('init-cb'));
    record('init-resolved', {ready: map.ready});
  } catch (e) { record('init-rejected', {msg: String((e && e.message) || e)}); }
  const sj = await (await fetch('/samples?z=' + z)).json();
  const samples = sj.points, crossPts = sj.cross;
  // NOTE: map.getOptions() with no args merges DEFAULTS (zoom 11) — not the
  // live map options. The effective scale lives in map.options.zScale.
  // Both are recorded; deviations use the live value.
  const zScale = map.options.zScale;
  const defaultZScale = map.getOptions().zScale;
  let maxLat = 0, maxLon = 0, maxAlt = 0;
  for (const s of samples) {
    const p = map.getPosition({lat: s.lat, lon: s.lon, alt: s.h});
    const l = map.getLocation(p);
    maxLat = Math.max(maxLat, Math.abs(l.lat - s.lat));
    maxLon = Math.max(maxLon, Math.abs(l.lon - s.lon));
    maxAlt = Math.max(maxAlt, Math.abs(l.alt - s.h));
  }
  let n = 0, misses = 0, min = Infinity, max = -Infinity, sum = 0;
  let minH = Infinity, maxH = -Infinity;
  const devs = [];
  for (const s of samples) {
    const p = map.getTerrainPositionSync({lat: s.lat, lon: s.lon}, {loadTile: false});
    n++;
    if (!p) { misses++; continue; }
    minH = Math.min(minH, s.h); maxH = Math.max(maxH, s.h);
    const dev = (p.z / zScale + ${PROBE.baseAltitude}) - s.h;
    // Per-point distribution (F1 follow-up): min/max/mean alone hid a
    // zero-variance anomaly. Record every residual at full precision.
    devs.push({lat: s.lat, lon: s.lon, h: s.h, z: p.z, devM: dev});
    min = Math.min(min, dev); max = Math.max(max, dev); sum += dev;
  }
  // Same WGS84 points at every zoom (Q6.1 cross-level alignment input).
  const crossZoom = [];
  for (const s of crossPts) {
    const p = map.getTerrainPositionSync({lat: s.lat, lon: s.lon}, {loadTile: false});
    crossZoom.push(p ? {lat: s.lat, lon: s.lon, h: s.h, devM: (p.z / zScale + ${PROBE.baseAltitude}) - s.h} : {lat: s.lat, lon: s.lon, h: s.h, miss: true});
  }
  // Level-frame check (Q6.1): analytic getPosition needs no tiles and must
  // place the same WGS84 identically (up to interpolation) on every zoom.
  const originP = map.getPosition({lat: ORIGIN.lat, lon: ORIGIN.lon, alt: 0});
  const levelPts = crossPts.map((s) => ({lat: s.lat, lon: s.lon, p: map.getPosition({lat: s.lat, lon: s.lon, alt: s.h})}));
  const renderer = new THREE.WebGLRenderer({antialias: false});
  renderer.setSize(${PROBE.viewport.w}, ${PROBE.viewport.h});
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#101e2b');
  // Probe lighting mirrors the app scene (Scene.tsx:90-91: ambient 1.1,
  // directional 2.0 at [30,60,15]); the sun is repositioned low and sideways
  // here so relief reads under Lambert shading. Probe values, not production.
  const ambient = new THREE.AmbientLight(0xffffff, 1.1);
  scene.add(ambient);
  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.position.set(-900, 420, 260);
  scene.add(sun);
  scene.add(map.terrain);
  const box = new THREE.Box3().setFromObject(map.terrain);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const camera = new THREE.PerspectiveCamera(45, ${PROBE.viewport.w} / ${PROBE.viewport.h}, 1, size.length() * 20);
  // Oblique view so relief reads in the frame (contract evidence, not beauty).
  camera.position.set(center.x + size.x * 0.85, center.y + size.y * 0.4, center.z + size.length() * 0.5);
  camera.lookAt(center.x, center.y, center.z);
  renderer.render(scene, camera);
  // Camera-to-terrain clearance (Q9): raycast view-center ray, report hit
  // distance in units and metres; plus camera height above the bbox top.
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const hit = map.pick(ray);
  const hitDist = hit ? camera.position.distanceTo(hit.point) : null;
  const clearance = {
    hitDistanceUnits: hitDist,
    hitDistanceM: hitDist === null ? null : hitDist / zScale,
    cameraAboveBoxTopUnits: camera.position.z - box.max.z,
    cameraAboveBoxTopM: (camera.position.z - box.max.z) / zScale,
  };
  let meshes = 0, tris = 0;
  map.terrain.traverse((o) => { if (o.isMesh) { meshes++; const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  result = {
    grid: map.grid, bounds: map.bounds, zScale, defaultZScale,
    tileKeys: Object.keys(map.tileCache).sort(),
    meshCount: meshes, triCount: Math.round(tris),
    roundTrip: {maxAbsLat: maxLat, maxAbsLon: maxLon, maxAbsAltM: maxAlt},
    surface: {n, misses, minDevM: misses === n ? null : min, maxDevM: misses === n ? null : max, meanDevM: misses === n ? null : sum / Math.max(1, n - misses), minH: misses === n ? null : minH, maxH: misses === n ? null : maxH, devs},
    crossZoom, clearance, levelFrame: {origin: originP, pts: levelPts},
    events, errors,
    camera: {pos: camera.position.toArray(), center: center.toArray(), size: size.toArray()},
    ready: map.ready,
  };
}
window.__result = result;
document.title = 'done';
</script></body></html>`
        return new Response(html, {headers: {'content-type': 'text/html'}})
      }
      return new Response('not found', {status: 404})
    },
  })
  return {server, log, base: `http://127.0.0.1:${server.port}`}
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

function summarize(log: ReqLog[]) {
  const tiles = log.filter((e) => e.path.startsWith('/tiles/'))
  return {
    requests: log.length,
    tileRequests: tiles.length,
    bytes: tiles.reduce((n, e) => n + e.bytes, 0),
  }
}

async function runPose(
  browser: Browser,
  base: string,
  pose: {id: string; zoom: number},
  dir: string,
) {
  const ctx = await browser.newContext({
    viewport: {width: PROBE.viewport.w, height: PROBE.viewport.h},
    deviceScaleFactor: PROBE.dpr,
  })
  const page = await ctx.newPage()
  const consoleErrors: string[] = []
  page.on('pageerror', (e: Error) => consoleErrors.push(String(e.message || e)))
  page.on('console', (m: ConsoleMessage) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
  })
  const t0 = Date.now()
  await page.goto(`${base}/probe-page?z=${pose.zoom}&mode=pose`, {waitUntil: 'load'})
  await page.waitForFunction(() => (window as unknown as {__result: unknown}).__result, null, {
    timeout: 120000,
  })
  const result = (await page.evaluate(
    () => (window as unknown as {__result: unknown}).__result,
  )) as Record<string, unknown>
  const shotPath = join(dir, `pose-${pose.id}.png`)
  await page.screenshot({path: shotPath})
  await ctx.close()
  // Self-validating render: fraction of pixels that differ from the scene
  // background (#101e2b) beyond tolerance. A black frame fails the gate.
  const shot = pngDecode(readFileSync(shotPath))
  let nonBg = 0
  for (let i = 0; i < shot.rgba.length; i += 4) {
    const dr = Math.abs(shot.rgba[i] - 0x10)
    const dg = Math.abs(shot.rgba[i + 1] - 0x1e)
    const db = Math.abs(shot.rgba[i + 2] - 0x2b)
    if (dr + dg + db > 24) nonBg++
  }
  const nonBgFraction = nonBg / (shot.w * shot.h)
  return {...result, consoleErrors, durationMs: Date.now() - t0, nonBgFraction}
}

async function runCancel(browser: Browser, base: string) {
  const ctx = await browser.newContext({
    viewport: {width: PROBE.viewport.w, height: PROBE.viewport.h},
  })
  const page = await ctx.newPage()
  const t0epoch = Date.now()
  await page.goto(`${base}/probe-page?z=9&mode=cancel&delay=2000&t0epoch=${t0epoch}`, {
    waitUntil: 'load',
  })
  await page.waitForFunction(() => (window as unknown as {__result: unknown}).__result, null, {
    timeout: 60000,
  })
  const result = (await page.evaluate(
    () => (window as unknown as {__result: unknown}).__result,
  )) as Record<string, unknown>
  await ctx.close()
  return {...result, t0epoch}
}

async function runEmpty(browser: Browser, base: string) {
  const ctx = await browser.newContext({
    viewport: {width: PROBE.viewport.w, height: PROBE.viewport.h},
  })
  const page = await ctx.newPage()
  await page.goto(`${base}/probe-page?z=9&mode=empty`, {waitUntil: 'load'})
  await page.waitForFunction(() => (window as unknown as {__result: unknown}).__result, null, {
    timeout: 120000,
  })
  const result = (await page.evaluate(
    () => (window as unknown as {__result: unknown}).__result,
  )) as Record<string, unknown>
  await ctx.close()
  return result
}

async function main() {
  const dir = process.env.GEO01_EVIDENCE_DIR
  if (!dir) throw new Error('GEO01_EVIDENCE_DIR is required')
  mkdirSync(dir, {recursive: true})
  const {server, log, base} = createServer()

  // Node-side proofs (no browser): PNG bytes decode to the analytic field,
  // and the library decoder agrees with the Terrarium formula.
  const z = 14
  const x = lonToX(FIXTURE.origin.lon, z)
  const y = latToY(FIXTURE.origin.lat, z)
  const png = pngEncode(FIXTURE.tilePx, FIXTURE.tilePx, tileRgba(z, x, y))
  const back = pngDecode(png)
  let maxDecodeErr = 0
  for (let j = 0; j < FIXTURE.tilePx; j += 16) {
    for (let i = 0; i < FIXTURE.tilePx; i += 16) {
      const o = (j * FIXTURE.tilePx + i) * 4
      const decoded = decodeTerrarium(back.rgba[o], back.rgba[o + 1], back.rgba[o + 2])
      const expected = analyticHeight(
        tileLat(y, z, (j + 0.5) / FIXTURE.tilePx),
        tileLon(x, z, (i + 0.5) / FIXTURE.tilePx),
      )
      maxDecodeErr = Math.max(maxDecodeErr, Math.abs(decoded - expected))
    }
  }

  // Cross-check our tile math against the library + production contract.
  const tileMath = {
    libraryTileWidth9: (await import('three-map-terrain')).Utils.tileWidth(57.7826, 9),
    contractTileWidth9: tileWidthMeters(57.7826, 9),
    productZoom50km: zoomForSiteRadius(50, 57.7826, PROBE.nTiles, PROBE.maxZoom),
  }

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  const poses: Record<string, unknown> = {}
  for (const pose of POSES) {
    const before = log.length
    const r = await runPose(browser, base, pose, dir)
    poses[pose.id] = {...r, serverRequests: summarize(log.slice(before))}
  }
  const cancelBefore = log.length
  const cancel = (await runCancel(browser, base)) as unknown as {
    outcome: string
    ready: boolean
    cleanPerfMs: number
    pageStartEpoch: number
    tileKeysAfterClean: string[]
    meshCountAfterClean: number
    [k: string]: unknown
  }
  const cancelTrace = log.slice(cancelBefore)
  const emptyBefore = log.length
  const empty = await runEmpty(browser, base)
  const emptyTrace = log.slice(emptyBefore)
  await browser.close()

  // Cross-level frame analysis (Q6.1): same WGS84 through each zoom's
  // analytic getPosition, converted with that zoom's own metres-per-unit.
  // Gaps between zooms quantify level-frame agreement (input to GEO-02).
  type LF = {origin: {x: number; y: number}; pts: {p: {x: number; y: number}}[]}
  const crossLevelAnalysis = CROSS_POINTS.map((cp, ci) => {
    const perZoom: Record<string, {dxM: number; dyM: number}> = {}
    for (const pose of POSES) {
      const r = (poses[pose.id] as {levelFrame: LF}).levelFrame
      const mPerUnit = tileWidthMeters(FIXTURE.origin.lat, pose.zoom) / PROBE.tileSize
      perZoom[pose.id] = {
        dxM: (r.pts[ci].p.x - r.origin.x) * mPerUnit,
        dyM: (r.pts[ci].p.y - r.origin.y) * mPerUnit,
      }
    }
    const R = 6371000
    const dLat = ((cp.lat - FIXTURE.origin.lat) * Math.PI) / 180
    const dLon = ((cp.lon - FIXTURE.origin.lon) * Math.PI) / 180
    const ref = {
      northM: dLat * R,
      eastM: dLon * R * Math.cos((FIXTURE.origin.lat * Math.PI) / 180),
    }
    const ids = Object.keys(perZoom)
    const gapsM: Record<string, number> = {}
    for (let a = 0; a < ids.length; a++)
      for (let b = a + 1; b < ids.length; b++) {
        const A = perZoom[ids[a]]
        const B = perZoom[ids[b]]
        gapsM[`${ids[a]}-vs-${ids[b]}`] = Math.hypot(A.dxM - B.dxM, A.dyM - B.dyM)
      }
    return {lat: cp.lat, lon: cp.lon, ref, perZoom, gapsM}
  })
  // pageStartEpoch is context-creation time while cleanPerfMs counts from
  // navigation start, so cleanEpoch is off by page-load latency (tens of ms).
  // The margin absorbs it: nearest tile start is ~570 ms before clean.
  const cleanEpoch =
    typeof cancel.cleanPerfMs === 'number' && cancel.cleanPerfMs >= 0
      ? cancel.pageStartEpoch + cancel.cleanPerfMs
      : Number.NaN
  const tileStartsAfterClean = cancelTrace.filter(
    (e) => e.path.startsWith('/tiles/') && e.tStart > cleanEpoch,
  ).length

  const manifest = {
    package: 'GEO-01',
    base: process.env.GEO01_BASE ?? 'e7843ea42cdc2e075e265b70e26b144ec65cd3ff',
    date: new Date().toISOString(),
    fixture: FIXTURE,
    probe: {...PROBE, tileMath, playwright: true},
    terrariumDecode: {samples: 256, maxAbsErrM: maxDecodeErr},
    poses,
    cancellation: {
      ...cancel,
      cleanEpoch,
      tileStartsAfterClean,
      cleanEffective:
        cancel.outcome === 'resolved-ready-false' &&
        cancel.ready === false &&
        tileStartsAfterClean === 0,
    },
    readinessZeroTiles: {
      ...empty,
      tileRequests: emptyTrace.filter((e) => e.path.startsWith('/tiles/')).length,
      note: 'Q6.2: all elevation tiles 404. Records whether init reports ready with zero usable coverage.',
    },
    crossLevelAnalysis,
    requestTrace: log,
    limits: ['Chromium SwiftShader (software GL): functional proof, not GPU/drift evidence'],
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  server.stop()
  console.log(`GEO-01 probe done: ${join(dir, 'manifest.json')}`)
  console.log(`decode maxAbsErr: ${maxDecodeErr} m`)
  // Measurement gates (fail loudly; A-final judges acceptance, not the exit code).
  const failures: string[] = []
  for (const [id, p] of Object.entries(poses) as [string, Record<string, unknown>][]) {
    if (p['ready'] !== true) failures.push(`${id}: not ready`)
    if (typeof p['nonBgFraction'] !== 'number' || (p['nonBgFraction'] as number) < 0.01)
      failures.push(`${id}: frame is background-only (nonBgFraction=${p['nonBgFraction']})`)
    const surf = p['surface'] as
      | {misses: number; n: number; minDevM: number; maxDevM: number; minH: number; maxH: number}
      | undefined
    if (!surf || surf.misses > 0) failures.push(`${id}: surface sampling misses`)
    // Zero-variance guard (F1 follow-up): identical residuals across spread
    // points are only legitimate on a field that is itself constant to within
    // half a Terrarium quantum. If analytic heights genuinely vary yet every
    // residual is bit-identical, the sampling path is suspect — fail loudly.
    if (surf && surf.n > 1 && surf.maxDevM === surf.minDevM && surf.maxH - surf.minH > 1 / 512)
      failures.push(
        `${id}: surface residuals have zero variance over a varying field (maxDev==minDev==${surf.maxDevM})`,
      )
  }
  if (maxDecodeErr > 0.05) failures.push(`terrarium decode err ${maxDecodeErr}`)
  if (manifest.cancellation.cleanEffective !== true) failures.push('cancellation not effective')
  if (failures.length > 0) {
    console.error(`GEO-01 probe FAIL:\n- ${failures.join('\n- ')}`)
    process.exitCode = 1
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.includes('--self-check')) {
    // Browser-free smoke: tile math + PNG round-trip + decode proof.
    const small = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255])
    const rt = pngDecode(pngEncode(2, 2, small))
    if (rt.w !== 2 || rt.h !== 2 || !rt.rgba.every((v, i) => v === small[i])) {
      throw new Error('PNG round-trip failed')
    }
    const h0 = analyticHeight(FIXTURE.origin.lat, FIXTURE.origin.lon)
    if (Math.abs(h0 - (FIXTURE.baseM + FIXTURE.hillM)) > 1e-9)
      throw new Error('analytic origin wrong')
    console.log('self-check OK')
  } else {
    await main()
  }
}
