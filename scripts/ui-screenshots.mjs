import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'

const output = resolve(process.env.UI_ARTIFACT_DIR || 'ui-artifacts')
const base = process.env.UI_BASE_URL || 'http://127.0.0.1:3000'
await mkdir(output, {recursive: true})
const now = Date.now()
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
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const manifest = []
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
  if (snapshot) await page.route('**/api/snapshot', (route) => route.fulfill({json: snapshot}))
  const capture = async (filename, locator = page) => {
    await locator.screenshot({
      path: resolve(output, filename + '.png'),
      animations: 'disabled',
      timeout: 20000,
    })
    manifest.push(filename + '.png')
  }
  try {
    await run(page, capture)
    assert.deepEqual(errors, [], 'Browser page errors')
    console.log('PASS:', name)
  } catch (e) {
    failures++
    console.error('FAIL:', name, e, 'URL:', page.url(), 'Page errors:', errors)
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
const desktop = {width: 1920, height: 1080}
try {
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
    // Wait for a real failed initialization, not just the first loading frame.
    await page
      .locator('.world[data-geo-status="error"][data-terrain-source="flat"]')
      .waitFor({timeout: 45000})
    assert.equal(await page.locator('.world').getAttribute('data-terrain'), 'fallback')
    await capture('12-terrain-fallback')
    const attemptsBeforeRecovery = tileAttempts
    assert(attemptsBeforeRecovery > 0, 'Initial outage must exercise the tile route')
    tilesBlocked = false
    await page
      .locator('.world[data-geo="ready"][data-terrain-source="tiles"]')
      .waitFor({timeout: 45000})
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 15000})
    assert(tileAttempts > attemptsBeforeRecovery, 'Tile engine should retry after the outage')
    await capture('13-terrain-recovered')
  })
  await scenario('terrain-partial-coverage', desktop, fixture, async (page, capture) => {
    // All healthy tiles stay visible when one non-centre elevation tile
    // and its ancestor fallback paths are temporarily unavailable.
    let blocked = true
    let blockedRequests = 0
    let failedTile = null
    const site = fixture.site
    await page.route('**/api/terrain/tiles/**', (route) => {
      const pathname = new URL(route.request().url()).pathname
      const segments = pathname.split('/')
      const z = Number(segments.at(-3))
      const x = Number(segments.at(-2))
      const y = Number(segments.at(-1)?.slice(0, -4))
      if (!pathname.includes('/api/terrain/tiles/') || ![z, x, y].every(Number.isInteger)) {
        return route.continue()
      }
      const n = 2 ** z
      const latRad = (site.lat * Math.PI) / 180
      const centreX = Math.floor(((site.lon + 180) / 360) * n)
      const centreY = Math.floor(
        ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
      )
      if (!failedTile && (x !== centreX || y !== centreY)) failedTile = {z, x, y}
      if (blocked && failedTile && z <= failedTile.z) {
        const shift = 2 ** (failedTile.z - z)
        if (x === Math.floor(failedTile.x / shift) && y === Math.floor(failedTile.y / shift)) {
          blockedRequests++
          return route.fulfill({status: 503})
        }
      }
      return route.continue()
    })
    await ready(page, '/?orbit=false', site.name)
    await page
      .locator('.world[data-geo-coverage="partial"][data-terrain-source="tiles"]')
      .waitFor({timeout: 45000})
    assert(failedTile !== null, 'A non-centre tile must be blocked')
    assert(blockedRequests > 0, 'The fixture must exercise the failure path')
    await capture('14-terrain-partial')
    blocked = false
    await page
      .locator('.world[data-geo-coverage="ready"][data-terrain-source="tiles"]')
      .waitFor({timeout: 45000})
    await capture('15-terrain-partial-recovered')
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
        screenshots: manifest,
        failures,
        fixture: 'Synthetic browser API responses except the empty real-backend scenario',
      },
      null,
      2,
    ),
  )
}
if (failures) process.exitCode = 1
