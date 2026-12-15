import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {PNG} from 'pngjs'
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
const fixtureOrigin = 'http://127.0.0.1:3001'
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
  const mapErrors = []
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') mapErrors.push(message.text())
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return [new URL(base).origin, fixtureOrigin].includes(url.origin)
      ? route.continue()
      : route.abort()
  })
  if (snapshot) await page.route('**/api/snapshot', (route) => route.fulfill({json: snapshot}))
  const capture = async (filename, locator = page) => {
    const pixels = await locator.screenshot({
      path: resolve(output, filename + '.png'),
      animations: 'disabled',
      timeout: 45000,
    })
    manifest.push(filename + '.png')
    return pixels
  }
  try {
    await run(page, capture)
    assert.deepEqual(errors, [], 'Browser page errors')
    console.log('PASS:', name)
  } catch (e) {
    failures++
    console.error(
      'FAIL:',
      name,
      e,
      'URL:',
      page.url(),
      'Page errors:',
      errors,
      'Map diagnostics:',
      mapErrors,
    )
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
  const bounds = await canvas.boundingBox()
  assert(
    bounds && bounds.height >= page.viewportSize().height * 0.9,
    'Map canvas must fill the viewport',
  )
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
  await scenario('landmark', {width: 1280, height: 800}, fixture, async (page, capture) => {
    await fetch(fixtureOrigin + '/control?flat=true', {method: 'POST'})
    try {
      await ready(page, '/?orbit=false#map=17.8/57.78005/14.16028/-28/52', fixture.site.name)
      await page
        .locator(
          '.world[data-terrain="ready"] [data-center-elevation="0"][data-landmark-count="1"]',
        )
        .waitFor()
      await page.getByRole('link', {name: /Fixture observatory by MeshDisplay/}).waitFor()
      // The fixture roof is plum. Check actual model pixels near its known map anchor.
      const roofPixels = (buffer) => {
        const {width, height, data} = PNG.sync.read(buffer)
        let count = 0
        for (let y = Math.floor(height * 0.15); y < height / 2; y++)
          for (let x = Math.floor(width * 0.43); x < width * 0.57; x++) {
            const i = (y * width + x) * 4
            if (data[i] > data[i + 1] * 1.3 && data[i + 2] > data[i + 1] * 1.25) count++
          }
        return count
      }
      await page.locator('[data-station-count="1"]').waitFor()
      await (async () => {
        const until = Date.now() + 15000
        while (roofPixels(await page.screenshot()) < 100) {
          assert.ok(Date.now() < until, 'Expected a rendered plum roof above the landmark anchor')
          await page.waitForTimeout(150)
        }
      })()
      assert.ok(roofPixels(await capture('14-landmark-observatory')) >= 100)
      await page.evaluate(() => (location.hash = 'map=10/57.78005/14.16028/-28/52'))
      await page.locator('[data-landmark-count="0"]').waitFor()
      assert.equal(await page.getByRole('link', {name: /Fixture observatory/}).count(), 0)
    } finally {
      await fetch(fixtureOrigin + '/control', {method: 'POST'})
    }
  })
  await scenario(
    'environment-layers',
    {width: 1280, height: 800},
    fixture,
    async (page, capture) => {
      await ready(page, '/?orbit=false#map=17/57.7833/14.15698/-28/52', fixture.site.name)
      await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
      await page.waitForFunction(
        () => {
          const h = document.querySelector('.map-host')?.dataset
          return (
            Number(h?.treeCount) >= 5 &&
            Number(h?.treeCount) <= 120 &&
            Number(h?.treeScattered) >= 5
          )
        },
        undefined,
        {timeout: 30000},
      )
      await capture('15-native-woodland')
      const camera = new URL(page.url()).hash
      await page.evaluate(() => {
        const canvas = document.querySelector('.scene canvas')
        const gl = canvas.getContext('webgl2')
        const extension = gl.getExtension('WEBGL_lose_context')
        if (!extension) throw new Error('Expected WEBGL_lose_context in Chromium')
        window.restoreMeshDisplayContext = () => extension.restoreContext()
        extension.loseContext()
      })
      await page.locator('.world[data-terrain="fallback"]').waitFor({timeout: 30000})
      await page.evaluate(() => window.restoreMeshDisplayContext())
      await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
      await page.waitForFunction(
        () => {
          const h = document.querySelector('.map-host')?.dataset
          return Number(h?.treeCount) >= 5 && Number(h?.treeScattered) >= 5
        },
        undefined,
        {timeout: 30000},
      )
      assert.equal(new URL(page.url()).hash, camera, 'Context restoration must retain camera')
      await capture('18-webgl-restored')
      await page.evaluate(() => (location.hash = 'map=16/57.7808/14.1647/-28/52'))
      await page.waitForFunction(
        () => Number(document.querySelector('.map-host')?.dataset.waterPieces) > 0,
        undefined,
        {timeout: 30000},
      )
      await capture('16-native-water')
      await page.evaluate(() => (location.hash = 'map=17/57.7808/14.1609/-28/52'))
      await page.waitForFunction(
        () => Number(document.querySelector('.map-host')?.dataset.roofCount) > 0,
        undefined,
        {timeout: 30000},
      )
      await capture('17-native-roofs')
    },
  )
  await scenario(
    'native-appearance',
    {width: 1280, height: 800},
    fixture,
    async (page, capture) => {
      await ready(page, '/?orbit=false#map=17/57.7808/14.1609/-28/52', fixture.site.name)
      await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
      await page.waitForFunction(
        () => {
          const h = document.querySelector('.map-host')?.dataset
          return (
            Number(h?.powerSupports) >= 2 &&
            Number(h?.powerSpans) > 0 &&
            Number(h?.streetLamps) > 0 &&
            Number(h?.streetObjects) > 0 &&
            h?.labelOcclusion === 'true'
          )
        },
        undefined,
        {timeout: 30000},
      )
      await capture('19-native-infrastructure')
      const lighting = page.getByRole('combobox', {name: 'Lighting theme'})
      const weather = page.getByRole('combobox', {name: 'Illustrative weather'})
      const season = page.getByRole('combobox', {name: 'Vegetation season'})
      await lighting.selectOption('dawn')
      await page.locator('.map-host[data-theme="dawn"]').waitFor()
      await capture('20-dawn')
      await lighting.selectOption('dusk')
      await page.locator('.map-host[data-theme="dusk"]').waitFor()
      await capture('21-dusk')
      await lighting.selectOption('night')
      await page.locator('.map-host[data-theme="night"]').waitFor()
      await capture('22-night')
      await lighting.selectOption('day')
      await season.selectOption('autumn')
      await page.locator('.map-host[data-theme="day"][data-season="autumn"]').waitFor()
      for (const preset of ['fog', 'cloudy', 'rain', 'snow']) {
        if (preset === 'snow') await season.selectOption('winter')
        await weather.selectOption(preset)
        await page.waitForFunction(
          (name) => {
            const h = document.querySelector('.map-host')?.dataset
            return (
              h?.weather === name &&
              Number(h.weatherLayers) === 1 &&
              (!['rain', 'snow'].includes(name) || Number(h.weatherParticles) > 0)
            )
          },
          preset,
          {timeout: 30000},
        )
        await capture('23-native-' + preset)
      }
      await weather.selectOption('clear')
      await page.locator('.map-host[data-weather="clear"][data-weather-layers="0"]').waitFor()
    },
  )
  await scenario('terrain-recovery', desktop, fixture, async (page, capture) => {
    await fetch(fixtureOrigin + '/control?blocked=true', {method: 'POST'})
    try {
      await ready(page, '/?orbit=false', fixture.site.name)
      await page.locator('.world[data-terrain="fallback"]').waitFor({timeout: 20000})
      await capture('12-terrain-fallback')
    } finally {
      await fetch(fixtureOrigin + '/control?blocked=false', {method: 'POST'})
    }
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
    await capture('13-terrain-recovered')
  })
  await scenario('desktop', desktop, fixture, async (page, capture) => {
    await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', fixture.site.name)
    await page.getByText('CONNECTED', {exact: true}).waitFor()
    assert.equal(
      await page.getByRole('button', {name: 'labels', exact: true}).getAttribute('aria-pressed'),
      'true',
    )
    await page.waitForFunction(
      (id) => document.querySelector('.map-host')?.dataset.visibleLabels?.split(',').includes(id),
      ids[0],
      {timeout: 30000},
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    await page.waitForFunction(
      () =>
        Number(document.querySelector('[data-station-count]')?.getAttribute('data-station-count')) >
        0,
    )
    await page.waitForFunction(
      () =>
        Number(document.querySelector('[data-link-count]')?.getAttribute('data-link-count')) > 0,
    )
    await page.getByRole('button', {name: /fullscreen/i}).waitFor()
    await page.locator('.native-attribution .maplibregl-ctrl-attrib').waitFor()
    await capture('01-desktop-overview')
    await capture('02-header', page.locator('.header'))
    await capture('03-radio-activity', page.locator('.activity'))
    await capture('04-controls', page.locator('footer'))
    await page.getByRole('button', {name: 'labels', exact: true}).click()
    await page.locator('.map-host[data-label-mode="dots"]').waitFor()
    await page.getByRole('button', {name: 'traffic', exact: true}).click()
    await page
      .locator('button[aria-pressed="false"]')
      .filter({hasText: /^traffic$/})
      .waitFor()
    assert.equal(
      await page.getByRole('button', {name: 'traffic', exact: true}).getAttribute('aria-pressed'),
      'false',
    )
    await page.waitForFunction(
      () => document.querySelector('[data-link-count]')?.getAttribute('data-link-count') === '0',
    )
    await capture('05-layers-hidden')
    await page.getByRole('combobox', {name: 'Select station'}).selectOption(ids[0])
    await page.locator('.focus-card').waitFor()
    await page.getByRole('heading', {name: 'North repeater', exact: true}).waitFor()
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
    await page.waitForFunction(
      () =>
        Number(document.querySelector('.map-host')?.getAttribute('data-camera-range')) >= 50 &&
        Number(document.querySelector('.map-host')?.getAttribute('data-camera-range')) <= 300 &&
        Number(document.querySelector('.map-host')?.getAttribute('data-station-count')) > 0,
      undefined,
      {timeout: 30000},
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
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
