import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdir, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'

const output = resolve(process.env.UI_ARTIFACT_DIR || 'ui-artifacts')
const base = process.env.UI_BASE_URL || 'http://127.0.0.1:3000'
// Record the exact code revision in every manifest so screenshots stay
// traceable (QA-01 manifest requirement). Falls back to 'unknown' when
// repository metadata is unavailable (e.g. exported artifact).
let harnessSha = 'unknown'
try {
  harnessSha = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim()
} catch {
  // Manifest records 'unknown'; the run itself is unaffected.
}
function parsePose(pageUrl) {
  const url = new URL(pageUrl)
  const param = (name) => url.searchParams.get(name)
  return {
    sky: param('sky'),
    quality: param('quality'),
    orbit: param('orbit'),
    labels: param('labels'),
    traffic: param('traffic'),
    kiosk: param('kiosk'),
    selected: param('selected'),
  }
}
await mkdir(output, {recursive: true})
// Freeze the wall clock for mocked snapshots, but leave timers and animation
// frames live so tile retry, camera state and idle controls still run.
const fixtureTime = new Date('2026-01-15T15:00:00.000Z')
const now = fixtureTime.getTime()
const ids = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6'].map((p) => p.repeat(32))
const nodes = [
  ['North repeater', 'repeater', 57.94, 14.06],
  ['West repeater', 'repeater', 57.76, 13.89],
  ['Club observer', 'observer', 57.78, 14.16],
  ['East repeater', 'repeater', 57.85, 14.44],
  ['South repeater', 'repeater', 57.61, 14.2],
  ['Room server', 'room', 57.7, 14.42],
].map(([name, kind, lat, lon], i) => ({id: ids[i], name, kind, lat, lon, lastSeen: now}))
const fixture = {
  // Must satisfy the versioned snapshot contract in src/shared/api.ts; the
  // client validates every payload with parseSnapshot() and renders the
  // loading state when the shape or version mismatches.
  version: 2,
  site: {name: 'MeshDisplay · UI fixture', lat: 57.7826, lon: 14.1618, radiusKm: 35},
  source: 'connected',
  nodes,
  observers: [
    {
      id: ids[2],
      name: 'Club observer',
      region: 'TEST',
      lastSeen: now,
      status: 'online',
      firmware: 'fixture',
      batteryMv: 4100,
      presence: 'live',
    },
  ],
  recent: [4, 5, 3, 8, 2, 4, 6].map((kind, i) => ({
    id: i + 1,
    observerId: ids[2],
    time: now - i * 1000,
    kind,
    route: i % 2 ? 'D' : 'F',
    hops: i % 3,
    rssi: -88 - i * 3,
    snr: 7.5 - i * 0.5,
    senderId: null,
    lastHop: null,
    packetHash: null,
  })),
  links: [
    [0, 2, 'direct-advert'],
    [1, 2, 'inferred'],
    [3, 2, 'neighbor-report'],
    [4, 2, 'inferred'],
    [5, 2, 'direct-advert'],
  ].map(([from, to, confidence], i) => ({
    id: String(i),
    from: ids[from],
    to: ids[to],
    time: now,
    confidence,
  })),
  receptionsPerMinute: 42,
  lastPacket: now,
  generatedAt: now,
  packets: [],
  siteStats: {nodes: nodes.length, liveObservers: 1, receptionsPerMinute: 42},
}
const browser = await chromium.launch({
  headless: true,
  ...(process.env.UI_CHROMIUM_PATH ? {executablePath: process.env.UI_CHROMIUM_PATH} : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const manifest = []
const captures = {}
let failures = 0
async function scenario(name, viewport, snapshot, run) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  if (snapshot) {
    // Keep native requestAnimationFrame and timers; a fake frame scheduler
    // can replay missed frames under software rendering and skew the probe.
    await page.addInitScript((time) => {
      const NativeDate = globalThis.Date
      globalThis.Date = new Proxy(NativeDate, {
        apply: () => new NativeDate(time).toString(),
        construct: (target, args, newTarget) =>
          Reflect.construct(target, args.length ? args : [time], newTarget),
        get: (target, key, receiver) =>
          key === 'now' ? () => time : Reflect.get(target, key, receiver),
      })
    }, now)
    await page.route('**/api/snapshot', (route) => route.fulfill({json: snapshot}))
  }
  await page.addInitScript(() => {
    // Capture-only probe; count core WebGL2 draw entry points, not Three.js
    // renderer.info or triangles. Ignore frames without submitted draws.
    if (typeof WebGL2RenderingContext === 'undefined') return
    const frames = []
    let draws = 0
    const proto = WebGL2RenderingContext.prototype
    for (const name of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
    ]) {
      const original = proto[name]
      proto[name] = function (...args) {
        draws++
        return original.apply(this, args)
      }
    }
    function sample() {
      if (draws) {
        frames.push(draws)
        if (frames.length > 12) frames.shift()
      }
      draws = 0
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
    window.__meshdisplayScreenshotFrames = frames
  })
  const capture = async (filename, locator = page) => {
    const scene = await page.evaluate(() => {
      const world = document.querySelector('.world')
      const canvas = world?.querySelector('canvas')
      return {
        canvasPixels: canvas ? [canvas.width, canvas.height] : null,
        terrain: world?.dataset.terrain ?? null,
        geography: world?.dataset.geo ?? null,
        tileZoom: world?.dataset.geoZoom ?? null,
        tileProgress: world?.dataset.geoProgress ?? null,
        webgl2DrawsPerFrame: [...(window.__meshdisplayScreenshotFrames ?? [])],
      }
    })
    await locator.screenshot({
      path: resolve(output, filename + '.png'),
      animations: 'disabled',
      timeout: 20000,
    })
    manifest.push(filename + '.png')
    // Probe hook for QA-01 readiness evidence: present only in
    // --mode visual-test builds (VisualTestProbe); otherwise null.
    const probe = await page
      .evaluate(() => window.meshDisplayVisualSample?.() ?? null)
      .catch(() => null)
    captures[filename + '.png'] = {
      sha: harnessSha,
      capturedAt: new Date().toISOString(),
      pose: parsePose(page.url()),
      probe,
      url: new URL(page.url()).pathname + new URL(page.url()).search,
      viewport,
      deviceScaleFactor: 1,
      dataOrigin: snapshot ? 'synthetic-snapshot' : 'local-backend',
      sourceState: snapshot?.source ?? null,
      nodes: snapshot?.nodes.length ?? null,
      ...scene,
    }
  }
  try {
    await run(page, capture)
    assert.deepEqual(errors, [], 'Browser page errors')
    console.log('PASS:', name)
  } catch (e) {
    failures++
    console.error('FAIL:', name, e, 'URL:', page.url(), 'Page errors:', errors)
    if (name.startsWith('geography-')) {
      console.error(
        'Geography at failure:',
        await page.evaluate(() => window.meshDisplayVisualSample?.() ?? null),
      )
    }
    try {
      await writeFile(resolve(output, 'failed-' + name + '.html'), await page.content())
    } catch {
      // Best-effort failure artifact; the original error is already recorded.
    }
    try {
      await capture('failed-' + name)
    } catch {
      // Best-effort failure screenshot; the original error is already recorded.
    }
  } finally {
    await context.close()
  }
}
async function ready(page, path, title) {
  const response = await page.goto(base + path, {waitUntil: 'domcontentloaded', timeout: 30000})
  assert(response?.ok(), 'Document HTTP response failed')
  await page.getByRole('heading', {name: title, exact: true}).waitFor({timeout: 30000})
  const canvas = page.locator('.scene canvas')
  await canvas.waitFor({state: 'visible', timeout: 30000})
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector('.scene canvas')
      if (!(canvas instanceof HTMLCanvasElement)) return false
      const gl = canvas.getContext('webgl2')
      return !!gl && !gl.isContextLost() && gl.drawingBufferWidth > 0
    },
    undefined,
    {timeout: 15000},
  )
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
}
// Readiness is defined once in product code (`src/shared/readiness.ts`,
// sampled by `src/engine/terrain/VisualTestProbe.tsx`). The harness consumes
// that report verbatim: a scenario passes only when the probe itself reports
// ready, with real feature/mesh counts per vector layer. No thresholds live
// here, so the contract cannot drift between renderer and harness.
async function waitForGeography(page) {
  // The passing report itself is the evidence: the predicate returns the
  // probe sample (not a boolean), so no second sampling roundtrip can
  // observe a later frame. The asserts below re-check the returned report
  // as sanity documentation, they never re-sample the page.
  const result = await page.waitForFunction(
    () => {
      const sample = window.meshDisplayVisualSample?.()
      return sample?.ready === true ? sample : false
    },
    undefined,
    {
      timeout: 45000,
    },
  )
  const sample = await result.jsonValue()
  assert(sample?.ready === true, 'Expected the readiness probe to report ready')
  assert(sample.terrainReady, 'Expected terrain tiles to be fully loaded')
  assert(sample.vectorReady, 'Expected every vector layer to have drawn geometry')
  assert(sample.labelsReady, 'Expected all visible labels to be placed')
  assert(sample.cameraSettled, 'Expected the camera to settle for 3 frames')
  assert.equal(sample.error, null)
  return sample
}

async function geographicScenarios(metadataUrl) {
  const response = await fetch(metadataUrl)
  assert(response.ok, 'Fixture metadata unavailable')
  const {version, seed, origin} = await response.json()
  // Contract version lives in `src/shared/readiness.ts` (QA_FIXTURE_VERSION)
  // and is served verbatim by the fixture; the harness pins the same string.
  assert.equal(version, 'qa-neighborhood-v1')
  // QA-01 scenario poses (documented in docs/visual/QA-01-fixture.md):
  // - region: 8 km radius, day sky, unselected overview (R1 analogue).
  // - station: 1 km radius, dusk sky, reference station selected (R2 analogue).
  for (const [view, radiusKm, sky] of [
    ['region', 8, 'day'],
    ['station', 1, 'dusk'],
  ]) {
    const node = {...nodes[2], ...origin, name: 'QA reference station'}
    const snapshot = {
      ...fixture,
      site: {...origin, name: 'Synthetic geography · ' + version, radiusKm},
      nodes: [node],
      observers: [],
      links: [],
      recent: [],
      receptionsPerMinute: 0,
      lastPacket: null,
      siteStats: {nodes: 1, liveObservers: 0, receptionsPerMinute: 0},
    }
    await scenario('geography-' + view, desktop, snapshot, async (page, capture) => {
      const selected = view === 'station' ? '&selected=' + node.id : ''
      await ready(
        page,
        '/?orbit=false&traffic=false&labels=true&quality=medium&sky=' + sky + selected,
        snapshot.site.name,
      )
      const sample = await waitForGeography(page)
      // Provenienslås (QA-01b F-01): fixturens attribution ska synas i
      // sidfoten — aldrig en live-providers. Slår fel om VECTOR_ATTRIBUTION
      // tappas ur miljön (fallback = live-providerns attribution).
      await page
        .getByText('MeshDisplay synthetic QA geography', {exact: false})
        .first()
        .waitFor({timeout: 15000})
      const name = 'geography-' + view
      await capture(name)
      Object.assign(captures[name + '.png'], {fixtureVersion: version, seed, origin, ...sample})
    })
  }
}
const desktop = {width: 1920, height: 1080}
try {
  if (process.env.UI_GEO_FIXTURE_URL) await geographicScenarios(process.env.UI_GEO_FIXTURE_URL)
  await scenario('terrain-recovery', desktop, fixture, async (page, capture) => {
    // Geographic readiness contract: while elevation tiles AND the legacy
    // grid both fail, the flat fallback shows; once tiles recover, the
    // tile engine (not the grid) drives data-terrain to ready.
    let tilesBlocked = true
    let tileAttempts = 0
    // NOTE: trailing /** — a single * does not span the z/x/y.png segments.
    await page.route('**/api/terrain/tiles/**', (route) => {
      tileAttempts++
      if (tilesBlocked) return route.fulfill({status: 503})
      return route.continue()
    })
    await page.route('**/api/terrain/grid?*', (route) =>
      route.fulfill({
        json: {rows: 2, cols: 2, heights: [null, null, null, null], zoom: 9, complete: false},
      }),
    )
    await ready(page, '/?orbit=false', fixture.site.name)
    await page.locator('.world[data-terrain="fallback"]').waitFor()
    await capture('12-terrain-fallback')
    tilesBlocked = false
    await page.locator('.world[data-geo="ready"]').waitFor({timeout: 45000})
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 15000})
    assert(tileAttempts >= 2, 'Tile engine should have retried after the outage')
    await capture('13-terrain-recovered')
  })
  await scenario('desktop', desktop, fixture, async (page, capture) => {
    await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', fixture.site.name)
    await page.getByText('CONNECTED', {exact: true}).waitFor()
    assert.equal(
      await page.getByRole('button', {name: 'labels', exact: true}).getAttribute('aria-pressed'),
      'true',
    )
    await page
      .getByText('North repeater', {exact: true})
      .waitFor({state: 'visible', timeout: 15000})
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    await capture('01-desktop-overview')
    await capture('02-header', page.locator('.header'))
    await capture('03-radio-activity', page.locator('.activity'))
    await capture('04-controls', page.locator('footer'))
    await page.getByRole('button', {name: 'labels', exact: true}).click()
    await page.waitForFunction(() => !document.querySelector('.node-label'))
    await page.getByRole('button', {name: 'traffic', exact: true}).click()
    await page
      .locator('button[aria-pressed="false"]')
      .filter({hasText: /^traffic$/})
      .waitFor()
    assert.equal(
      await page.getByRole('button', {name: 'traffic', exact: true}).getAttribute('aria-pressed'),
      'false',
    )
    await capture('05-layers-hidden')
    await ready(
      page,
      '/?orbit=false&labels=true&traffic=true&kiosk=false&sky=dusk',
      fixture.site.name,
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    await capture('14-dusk-overview')
    await ready(
      page,
      '/?orbit=false&labels=true&traffic=true&kiosk=false&quality=low',
      fixture.site.name,
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    await capture('15-low-quality')
  })
  await scenario('kiosk', desktop, fixture, async (page, capture) => {
    await ready(page, '/?kiosk=true&orbit=false&labels=true&traffic=true', fixture.site.name)
    await page.getByRole('button', {name: 'Exit kiosk'}).waitFor()
    assert.equal(await page.getByRole('button', {name: 'labels', exact: true}).count(), 0)
    await capture('06-kiosk-tv')
    // Idle auto-hide: controls fade and the cursor disappears.
    await page.waitForTimeout(6000)
    await capture('07-kiosk-idle')
  })
  await scenario('focus', desktop, fixture, async (page, capture) => {
    await ready(
      page,
      `/?orbit=false&labels=true&traffic=true&kiosk=false&selected=${ids[0]}`,
      fixture.site.name,
    )
    await page.locator('.focus-card').waitFor({timeout: 15000})
    await page.getByText('North repeater', {exact: true}).first().waitFor()
    await capture('11-station-focus')
    await ready(
      page,
      `/?orbit=false&labels=true&traffic=true&kiosk=false&sky=dusk&selected=${ids[0]}`,
      fixture.site.name,
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    await page.locator('.focus-card').waitFor({timeout: 15000})
    await capture('16-dusk-station-focus')
  })
  await scenario('mobile', {width: 390, height: 844}, fixture, async (page, capture) => {
    await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', fixture.site.name)
    await capture('08-mobile')
  })
  await scenario('empty', {width: 1280, height: 720}, null, async (page, capture) => {
    await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', 'MeshDisplay')
    await page.getByText('No mapped infrastructure yet.', {exact: false}).waitFor()
    await capture('09-empty-real-backend')
  })
  await scenario(
    'offline',
    {width: 1280, height: 720},
    {...fixture, source: 'offline'},
    async (page, capture) => {
      await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', fixture.site.name)
      await page.getByText('OFFLINE', {exact: true}).waitFor()
      await capture('10-source-offline')
    },
  )
} finally {
  await browser.close()
  await writeFile(
    resolve(output, 'manifest.json'),
    JSON.stringify(
      {
        sha: harnessSha,
        screenshots: manifest,
        failures,
        browser: browser.version(),
        fixtureTime: fixtureTime.toISOString(),
        captures,
        fixture: 'Synthetic browser API responses except the empty real-backend scenario',
      },
      null,
      2,
    ),
  )
}
if (failures) process.exitCode = 1
