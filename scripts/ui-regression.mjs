import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {PNG} from 'pngjs'
import {chromium} from 'playwright'

const output = resolve(process.env.UI_ARTIFACT_DIR || 'ui-regression-artifacts')
const base = process.env.UI_BASE_URL || 'http://127.0.0.1:3000'
await mkdir(output, {recursive: true})
const now = Date.now()
const ids = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'].map((p) => p.repeat(32))
const nodes = [
  ['North repeater', 'repeater', 57.94, 14.06],
  ['West repeater', 'repeater', 57.76, 13.89],
  ['Club observer', 'observer', 57.78, 14.16],
  ['East repeater', 'repeater', 57.85, 14.44],
  ['South repeater', 'repeater', 57.61, 14.2],
  ['Room server', 'room', 57.7, 14.42],
  ['Depot repeater', 'repeater', 57.78005, 14.16028],
].map(([name, kind, lat, lon], i) => ({id: ids[i], name, kind, lat, lon, lastSeen: now}))
// Verified observer association, mirroring the Beacon observer_nodes contract:
// the club observer runs on the depot repeater, so the depot carries the
// accessory and the observer node shares its anchor without a second marker.
nodes[2].assoc = ids[6]
nodes[6].observerIds = [ids[2]]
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
    [3, 2, 'inferred'],
    [4, 2, 'inferred'],
    [5, 2, 'direct-advert'],
  ].map(([from, to, confidence], i) => ({
    id: String(i),
    from: ids[from],
    to: ids[to],
    time: now,
    confidence,
    quality: {
      snr: [8, 2, -3, -8, -12][i],
      rssi: -100,
      samples: 8,
      lastSeen: now,
      source: 'receptions',
      direction: 'directed',
    },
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
const results = []
const fixtureOrigin = 'http://127.0.0.1:3001'
let failures = 0
async function scenario(name, viewport, snapshot, run) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    hasTouch: name === 'touch-presentation',
    reducedMotion:
      name === 'miniature-city-pan' ||
      name === 'continuous-orbit' ||
      name === 'smooth-focus' ||
      name === 'camera-tour' ||
      name === 'packet-follow-live' ||
      name.startsWith('retro-assets-')
        ? 'no-preference'
        : 'reduce',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.stack || e.message))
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
  if (snapshot) await page.route('**/api/snapshot*', (route) => route.fulfill({json: snapshot}))
  try {
    await run(page)
    assert.deepEqual(errors, [], 'Browser page errors')
    results.push({name, status: 'success'})
    console.log('PASS:', name)
  } catch (e) {
    failures++
    results.push({name, status: 'failure', error: String(e)})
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
  } finally {
    await context.close()
  }
}
// The toolbar no longer has a selector. Exercise the supported station deep
// link without reloading the scene (so camera-flight assertions still apply).
async function selectStation(page, id) {
  await page.evaluate((id) => {
    const url = new URL(location.href)
    url.searchParams.set('selected', id)
    history.pushState(history.state, '', url.href)
    dispatchEvent(new PopStateEvent('popstate', {state: history.state}))
  }, id)
}

async function ready(page, path, title) {
  const url = new URL(path, base)
  if (!url.searchParams.has('quality')) url.searchParams.set('quality', 'quality')
  const response = await page.goto(url.href, {waitUntil: 'domcontentloaded', timeout: 30000})
  assert(response?.ok(), 'Document HTTP response failed')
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
  // Test setup enters the real temporary Explore mode by pressing the map.
  if (url.searchParams.get('kiosk') !== 'true') {
    if (await page.locator('.display.presenting').count()) await page.mouse.click(24, 80)
    await page.getByRole('heading', {name: title, exact: true}).waitFor({timeout: 30000})
  }
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
}
const desktop = {width: 1920, height: 1080}
const cityNodes = Array.from({length: 500}, (_, i) => ({
  id: (i + 1).toString(16).padStart(64, '0'),
  name: 'Station ' + i,
  kind: i % 4 === 0 ? 'observer' : 'repeater',
  lat: 57.782 + (Math.floor(i / 25) - 10) * 0.00045,
  lon: 14.162 + ((i % 25) - 12) * 0.00065,
  lastSeen: now,
}))
const cityFixture = {
  ...fixture,
  nodes: cityNodes,
  links: cityNodes.slice(0, 60).map((node, i) => ({
    id: 'city-' + i,
    from: node.id,
    to: cityNodes[i + 1].id,
    time: now,
    confidence: 'inferred',
    quality: {
      snr: [8, 2, -3, -8, -12][i % 5],
      rssi: -100,
      samples: 8,
      lastSeen: now,
      source: 'receptions',
      direction: 'directed',
    },
  })),
  siteStats: {...fixture.siteStats, nodes: cityNodes.length},
}
cityFixture.qualityLinks = cityFixture.links.map((link) => ({
  ...link,
  id: 'quality:' + link.id,
  time: now - 3600000,
  persistent: true,
  trafficAt: null,
  quality: {...link.quality, lastSeen: now - 3600000},
}))
async function measureCityNavigation(page) {
  const host = page.locator('.map-host')
  await page.evaluate(() => {
    const gaps = []
    const tasks = []
    let previous = performance.now()
    let frame = 0
    const sample = (now) => {
      gaps.push(now - previous)
      previous = now
      frame = requestAnimationFrame(sample)
    }
    frame = requestAnimationFrame(sample)
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push(entry.duration)
    })
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      observer.observe({entryTypes: ['longtask']})
    }
    window.stopPanMetrics = () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      return {gaps, tasks}
    }
  })
  // Exercise real scroll zoom across the building/POI tile thresholds before dragging.
  await page.mouse.move(640, 400)
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -180)
    await page.waitForTimeout(100)
  }
  await page.waitForFunction(
    () => Number(document.querySelector('.map-host')?.dataset.cameraZoom) >= 16,
  )
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(640, 400)
    await page.mouse.down()
    await page.mouse.move(i % 2 ? 880 : 400, 440, {steps: 16})
    await page.mouse.up()
  }
  const {gaps, tasks} = await page.evaluate(() => window.stopPanMetrics())
  assert.ok(gaps.length > 0, 'Expected sampled animation frames')
  const sorted = [...gaps].sort((a, b) => a - b)
  return {
    frames: gaps.length,
    p95GapMs: sorted[Math.floor((sorted.length - 1) * 0.95)],
    maxGapMs: Math.max(...gaps),
    longTasks: tasks.length,
    maxLongTaskMs: Math.max(0, ...tasks),
    pixelRatio: await host.getAttribute('data-pixel-ratio'),
    terrainDrapeSize: await host.getAttribute('data-terrain-drape-size'),
    terrainMeshSize: await host.getAttribute('data-terrain-mesh-size'),
  }
}

try {
  await fetch(fixtureOrigin + '/control?dense=true', {method: 'POST'})
  await scenario('miniature-city-pan', {width: 1280, height: 800}, cityFixture, async (page) => {
    await ready(
      page,
      '/?quality=performance&orbit=false#map=14/57.782/14.162/-28/40',
      fixture.site.name,
    )
    const host = page.locator('.map-host')
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
    await page.waitForFunction(
      () => {
        const h = document.querySelector('.map-host')?.dataset
        return (
          h?.engine === 'miniature' &&
          h.fog === 'disabled' &&
          Number(h.miniatureChunks) === 25 &&
          Number(h.centerElevation) > 0 &&
          Number(h.miniatureVectorTiles) === 25 &&
          h.miniatureSeamMismatches === '0' &&
          h.miniatureSeamFallbacks === '0' &&
          Number(h.miniatureBuildings) >= 25 * 200 &&
          Number(h.miniatureGabledBuildings) > 0 &&
          h.miniatureStyle === 'retro' &&
          Number(h.stationCount) > 0 &&
          Number(h.linkCount) > 0 &&
          h.linkStyle === 'retro-beam' &&
          Number(h.linkTriangles) === Number(h.linkCount) * 100
        )
      },
      undefined,
      {timeout: 45000},
    )
    const metrics = await measureCityNavigation(page)
    await page.waitForFunction(
      () => {
        const h = document.querySelector('.map-host')?.dataset
        return (
          h?.miniatureLevel === '14' &&
          h.miniatureFading === 'false' &&
          Number(h.miniatureTransitions) > 0 &&
          Number(h.miniatureChunks) === 25 &&
          Number(h.centerElevation) > 0 &&
          Number(h.stationCount) > 0
        )
      },
      undefined,
      {timeout: 45000},
    )
    Object.assign(metrics, {
      chunks: Number(await host.getAttribute('data-miniature-chunks')),
      cachedChunks: Number(await host.getAttribute('data-miniature-cached')),
      terrainTriangles: Number(await host.getAttribute('data-miniature-triangles')),
      seamMismatches: Number(await host.getAttribute('data-miniature-seam-mismatches')),
      seamFallbacks: Number(await host.getAttribute('data-miniature-seam-fallbacks')),
      drawCalls: Number(await host.getAttribute('data-draw-calls')),
      buildingCount: Number(await host.getAttribute('data-miniature-buildings')),
      gabledBuildings: Number(await host.getAttribute('data-miniature-gabled-buildings')),
      buildingBatches: Number(await host.getAttribute('data-miniature-building-batches')),
      transitions: Number(await host.getAttribute('data-miniature-transitions')),
    })
    await writeFile(resolve(output, 'miniature-city-pan.json'), JSON.stringify(metrics, null, 2))
    console.log('Miniature city pan metrics:', metrics)
    assert.equal(await host.getAttribute('data-terrain-drape-size'), '256')
    assert.equal(await host.getAttribute('data-terrain-mesh-size'), '32')
    assert.ok(metrics.cachedChunks <= 112)
    assert.ok(metrics.buildingCount <= 25 * 512)
    assert.ok(
      metrics.buildingCount >= 25 * 400,
      'Dense city should retain thousands of real footprints',
    )
    assert.ok(metrics.gabledBuildings > 0)
    assert.ok(metrics.buildingBatches <= 25 * 2)
    assert.equal(metrics.terrainTriangles, 25 * 2 * 32 ** 2)
    assert.equal(metrics.seamMismatches, 0)
    assert.equal(metrics.seamFallbacks, 0)
    if (process.env.UI_MAX_PAN_GAP_MS) {
      assert.ok(
        metrics.maxGapMs < Number(process.env.UI_MAX_PAN_GAP_MS),
        'Miniature city pan froze',
      )
    }
    const screenshot = await page.screenshot({path: resolve(output, 'miniature-city.png')})
    const pixels = PNG.sync.read(screenshot).data
    const colors = new Set()
    for (let i = 0; i < pixels.length; i += 4 * 97) {
      colors.add((pixels[i] >> 4) + ':' + (pixels[i + 1] >> 4) + ':' + (pixels[i + 2] >> 4))
    }
    assert.ok(colors.size > 20, 'Expected visible landscape and station colors')
    await fetch(fixtureOrigin + '/control', {method: 'POST'})
    await selectStation(page, cityNodes[20].id)
    await page.getByRole('button', {name: 'Settings', exact: true}).click()
    assert.equal(await page.getByRole('combobox', {name: 'Link display'}).count(), 0)
    assert.equal(await page.getByRole('button', {name: 'Station details'}).count(), 0)
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.linkCount) > 0,
    )
    assert.equal(await page.getByRole('combobox', {name: 'Map engine'}).count(), 0)
    assert.equal(await host.getAttribute('data-engine'), 'miniature')
  })

  await fetch(fixtureOrigin + '/control', {method: 'POST'})
  // Real production-app screenshots, not standalone model previews. Keep
  // all three node sculptures close together on a deterministic flat DEM
  // so the authored cable layout is visible and independently verifiable.
  {
    await fetch(fixtureOrigin + '/control?flat=true', {method: 'POST'})
    const center = {lat: 57.78005, lon: 14.16028}
    const localNodes = [
      {
        id: ids[6],
        name: 'Retro repeater',
        kind: 'repeater',
        ...center,
        lastSeen: now,
        observerIds: [ids[2]],
      },
      {
        id: ids[2],
        name: 'MQTT terminal',
        kind: 'observer',
        ...center,
        lastSeen: now,
        assoc: ids[6],
      },
      {
        id: ids[5],
        name: 'Retro room server',
        kind: 'room',
        lat: center.lat,
        lon: center.lon,
        lastSeen: now,
      },
      {
        id: ids[1],
        name: 'Retro companion',
        kind: 'companion',
        lat: center.lat - 0.00018,
        lon: center.lon - 0.00105,
        lastSeen: now,
      },
    ]
    const closeFixture = {
      ...fixture,
      nodes: localNodes,
      siteStats: {...fixture.siteStats, nodes: localNodes.length},
      links: [
        {...fixture.links[0], from: ids[6], to: ids[5], payloadType: 4, time: now - 60000},
        {...fixture.links[1], from: ids[1], to: ids[6], payloadType: 2, time: now - 60000},
      ],
    }
    await scenario(
      'retro-assets-miniature',
      {width: 1280, height: 800},
      closeFixture,
      async (page) => {
        let phase = 0
        let sentPhase = 0
        let trafficEvents = []
        await page.route('**/api/snapshot*', (route) => {
          const timestamp = Date.now()
          if (phase !== sentPhase) {
            sentPhase = phase
            const link = closeFixture.links[0]
            // Fixed, already-delayed observations, not synthetic timestamp refreshes.
            trafficEvents = [4, 2, 4].map((payloadType, i) => ({
              id: 'burst:' + phase + ':' + i,
              from: link.from,
              to: link.to,
              heardAt: timestamp - 4500 + i * 100,
              payloadType,
              confidence: link.confidence,
              metadata: {
                updatedAt: timestamp,
                sender: {id: ids[1], name: 'Retro companion', evidence: 'origin'},
              },
            }))
          }
          return route.fulfill({
            json: {
              ...closeFixture,
              generatedAt: timestamp,
              trafficEvents,
            },
          })
        })
        await ready(
          page,
          '/?quality=quality&orbit=false&packetDisplay=off#map=16.3/57.78005/14.16028/-55/40',
          fixture.site.name,
        )
        await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
        await page.waitForFunction(
          () => {
            const h = document.querySelector('.map-host')?.dataset
            return (
              h?.stationAssetSet === 'retro-v2' &&
              h.stationWorldHeight === '180' &&
              Number(h.stationDisplaced) >= 1 &&
              Number(h.stationCount) >= 3 &&
              Number(h.stationAccessory) >= 1 &&
              Number(h.stationCables) >= 1 &&
              Number(h.linkCount) >= 2 &&
              !h.stationAssetError
            )
          },
          undefined,
          {timeout: 45000},
        )
        await page.screenshot({path: resolve(output, 'retro-stations-miniature.png')})
        phase = 1
        await page.waitForFunction(
          () => {
            const count = Number(document.querySelector('.map-host')?.dataset.nodeReactions)
            return count > 0 && count <= 24
          },
          undefined,
          {timeout: 35000},
        )
        await page.waitForFunction(
          () => {
            const h = document.querySelector('.map-host')?.dataset
            return (
              Number(h?.packetModels) > 0 &&
              Number(h?.packetModels) + Number(h?.packetPulses) >= 2 &&
              /packet_(advert|text)/.test(h?.packetAssetNames ?? '')
            )
          },
          undefined,
          {timeout: 35000},
        )
        await page.screenshot({path: resolve(output, 'retro-packets-miniature.png')})
        assert.ok(Number(await page.locator('.map-host').getAttribute('data-packet-labels')) <= 8)
        const metrics = await page.locator('.map-host').evaluate((host) => ({...host.dataset}))
        await writeFile(
          resolve(output, 'retro-assets-miniature.json'),
          JSON.stringify(metrics, null, 2),
        )
        await page.getByRole('button', {name: 'Settings', exact: true}).click()
        assert.equal(await page.getByRole('combobox', {name: 'Packet animation'}).count(), 0)
        // The obsolete URL cannot disable packet models. Fresh traffic still
        // animates while the settings panel is open.
        phase = 2
        await page.waitForFunction(
          () => Number(document.querySelector('.map-host')?.dataset.packetModels) > 0,
          undefined,
          {timeout: 35000},
        )
      },
    )
  }
  await fetch(fixtureOrigin + '/control', {method: 'POST'})

  await scenario('context-recovery', {width: 1280, height: 800}, fixture, async (page) => {
    await ready(page, '/?orbit=false#map=16/57.78005/14.16028/-28/40', fixture.site.name)
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
    const before = Number(await page.locator('.map-host').getAttribute('data-camera-zoom'))
    await page.evaluate(() => {
      const extension = document
        .querySelector('.scene canvas')
        .getContext('webgl2')
        .getExtension('WEBGL_lose_context')
      if (!extension) throw new Error('Expected WEBGL_lose_context')
      window.restoreMeshDisplayContext = () => extension.restoreContext()
      extension.loseContext()
    })
    await page.locator('.world[data-terrain="fallback"]').waitFor({timeout: 30000})
    await page.evaluate(() => window.restoreMeshDisplayContext())
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.miniatureChunks) === 25,
    )
    assert.ok(
      Math.abs(Number(await page.locator('.map-host').getAttribute('data-camera-zoom')) - before) <
        0.1,
    )
  })
  await scenario('lighting-and-flat-map', {width: 1280, height: 800}, fixture, async (page) => {
    await ready(
      page,
      '/?engine=native&orbit=false#map=16/57.78005/14.16028/-28/40',
      fixture.site.name,
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
    assert.equal(await page.locator('.map-host').getAttribute('data-engine'), 'miniature')
    await page.getByRole('button', {name: 'Settings', exact: true}).click()
    assert.equal(await page.getByRole('combobox', {name: 'Map engine'}).count(), 0)
    await page.getByRole('combobox', {name: 'Lighting theme'}).selectOption('night')
    await page.locator('.map-host[data-theme="night"][data-daylight="0.000"]').waitFor()
    await page.getByRole('combobox', {name: 'Lighting theme'}).selectOption('day')
    await page.locator('.map-host[data-theme="day"][data-daylight="1.000"]').waitFor()
    await page.getByRole('combobox', {name: 'Lighting theme'}).selectOption('auto')
    await page.locator('.map-host[data-theme="auto"]').waitFor()
    const daylight = Number(await page.locator('.map-host').getAttribute('data-daylight'))
    assert.ok(daylight >= 0 && daylight <= 1)
    await page.getByRole('combobox', {name: 'Lighting theme'}).selectOption('day')
    assert.equal(await page.getByRole('combobox', {name: 'Terrain detail'}).count(), 0)
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
  })
  await scenario('terrain-recovery', desktop, fixture, async (page) => {
    await fetch(fixtureOrigin + '/control?blocked=true', {method: 'POST'})
    try {
      await ready(page, '/?orbit=false', fixture.site.name)
      await page.locator('.world[data-terrain="fallback"]').waitFor({timeout: 20000})
    } finally {
      await fetch(fixtureOrigin + '/control?blocked=false', {method: 'POST'})
    }
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
  })
  await scenario('typography', desktop, fixture, async (page) => {
    const fontRequests = new Set()
    page.on('request', (request) => {
      if (request.resourceType() === 'font') fontRequests.add(request.url())
    })
    await ready(page, '/?kiosk=false&orbit=false&tour=false', fixture.site.name)
    const result = await page.evaluate(async () => {
      const text = 'ÅÄÖ åäö MeshDisplay'
      const pixel = await document.fonts.load('600 18px "Pixelify Sans"', text)
      const rubik = await document.fonts.load('400 14px "Rubik"', text)
      return {
        body: getComputedStyle(document.body).fontFamily,
        heading: getComputedStyle(document.querySelector('h1')).fontFamily,
        button: getComputedStyle(document.querySelector('button')).fontFamily,
        pixel: pixel.some((face) => face.status === 'loaded'),
        rubik: rubik.some((face) => face.status === 'loaded'),
        families: [...document.fonts].map((face) =>
          face.family.replaceAll('"', '').replaceAll("'", ''),
        ),
      }
    })
    assert.match(result.body, /^"?Rubik"?$/)
    assert.match(result.heading, /Pixelify Sans/)
    assert.match(result.button, /^"?Rubik"?$/)
    assert.ok(result.pixel && result.rubik, 'Both local faces must load')
    assert.deepEqual([...new Set(result.families)].sort(), ['Pixelify Sans', 'Rubik'])
    assert.equal(fontRequests.size, 2)
    for (const url of fontRequests) {
      assert.equal(new URL(url).origin, new URL(base).origin)
      assert.match(new URL(url).pathname, /^\/fonts\/(PixelifySans|Rubik)-Variable\.ttf$/)
    }
  })
  await scenario('desktop', desktop, fixture, async (page) => {
    await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', fixture.site.name)
    await page.getByText('CONNECTED', {exact: true}).waitFor()
    assert.equal(
      await page.getByRole('button', {name: 'labels', exact: true}).getAttribute('aria-pressed'),
      'true',
    )
    await page.locator('.miniature-label:not([hidden])').first().waitFor({timeout: 30000})
    assert.ok(
      await page.locator('.miniature-label:not([hidden])').evaluateAll((labels) =>
        labels.every((label) => {
          const style = getComputedStyle(label)
          return (
            style.maxWidth === 'none' &&
            style.textOverflow !== 'ellipsis' &&
            label.scrollWidth <= label.clientWidth
          )
        }),
      ),
      'Visible node names must never be truncated',
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    // Overview scale shows lightweight markers for every station; sculptures
    // appear only when their projected extent warrants a GLB LOD.
    await page.waitForFunction(
      () =>
        Number(
          document.querySelector('[data-station-markers]')?.getAttribute('data-station-markers'),
        ) > 0,
    )
    assert.equal(await page.locator('.map-host').getAttribute('data-station-marker-size'), '14')
    assert.equal(await page.locator('.map-host').getAttribute('data-terrain-exaggeration'), '2')
    await page.waitForFunction(
      () =>
        Number(document.querySelector('[data-link-count]')?.getAttribute('data-link-count')) > 0,
    )
    assert.equal(await page.getByRole('button', {name: /fullscreen/i}).count(), 0)
    await page.locator('.miniature-credits').waitFor()
    await page.locator('.header').waitFor({state: 'visible'})
    await page.locator('footer').waitFor({state: 'visible'})
    assert.equal(await page.getByRole('combobox', {name: 'Select station'}).count(), 0)
    for (const selector of ['.header', 'footer']) {
      const bounds = await page.locator(selector).boundingBox()
      assert.ok(Math.abs(bounds.x + bounds.width / 2 - page.viewportSize().width / 2) <= 2)
    }
    await page.getByRole('button', {name: 'labels', exact: true}).click()
    await page.locator('.map-host[data-label-mode="dots"]').waitFor()
    for (const name of ['traffic', 'orbit', 'Autopilot', 'Exit presentation', 'Station details']) {
      assert.equal(await page.getByRole('button', {name, exact: true}).count(), 0)
    }
    await selectStation(page, ids[0])
    await page.locator('.station-bubble:not([hidden])').waitFor({timeout: 30000})
    await page.locator('.station-bubble').getByText('North repeater', {exact: true}).waitFor()
    await page.locator('.station-bubble').click()
    assert.equal(new URL(page.url()).searchParams.get('selected'), ids[0])
    const panel = await page.locator('.station-info-panel').boundingBox()
    assert.ok(panel && panel.x < 30)
    await page.mouse.click(1180, 120)
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('selected'))
    await page.locator('.station-bubble').waitFor({state: 'hidden'})
    assert.equal(await page.locator('.focus-card').count(), 0)
  })
  await scenario('kiosk', desktop, fixture, async (page) => {
    await ready(
      page,
      '/?kiosk=true&tour=false&orbit=false&labels=true&traffic=true',
      fixture.site.name,
    )
    await page.locator('.display.presenting').waitFor()
    await page.locator('.map-host[data-text-scale="1.5"]').waitFor()
    assert.equal(await page.locator('.header, footer, .focus-card').count(), 0)
    assert.ok((await page.locator('.miniature-label:not([hidden])').count()) <= 8)
    const bookmark = new URL(page.url()).hash
    await page.mouse.move(400, 300)
    await page.mouse.wheel(0, -180)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    assert.equal(await page.locator('.display.presenting').count(), 1)
    assert.equal(new URL(page.url()).hash, bookmark)
    await page.mouse.click(400, 300)
    await page.getByRole('button', {name: 'Resume presentation'}).waitFor()
    await page.getByRole('button', {name: 'Resume presentation'}).click()
    await page.locator('.display.presenting').waitFor()
    assert.equal(await page.locator('.header, footer').count(), 0)
    await page.mouse.click(400, 300)
    await page.getByRole('button', {name: 'Resume presentation'}).waitFor()
    await page.clock.install()
    await selectStation(page, ids[0])
    await page.getByRole('button', {name: 'Settings', exact: true}).click()
    assert.equal(
      await page.getByRole('checkbox', {name: 'Resume presentation after 2 minutes'}).count(),
      0,
    )
    await page.clock.fastForward(121000)
    await page.locator('.display.presenting').waitFor()
    assert.equal(await page.locator('.header, footer, .settings-panel').count(), 0)
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('selected'))
  })
  await scenario('freeze-view', desktop, fixture, async (page) => {
    await ready(page, '/?labels=true#map=16/57.782/14.162/-28/40', fixture.site.name)
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    const host = page.locator('.map-host')
    await page.getByRole('button', {name: 'Freeze view', exact: true}).click()
    await page.locator('.display.frozen').waitFor()
    await page.locator('.map-host[data-camera-frozen="true"]').waitFor()
    const pose = async () => [
      await host.getAttribute('data-camera-position'),
      await host.getAttribute('data-camera-target'),
      await host.getAttribute('data-camera-bearing'),
      await host.getAttribute('data-camera-pitch'),
    ]
    const frozenPose = await pose()
    assert.equal(await page.locator('.header, footer, .settings-panel').count(), 0)
    assert.equal(await host.getAttribute('data-camera-tour'), 'off')
    await page.clock.install()
    await page.mouse.wheel(0, -180)
    await page.clock.fastForward(181000)
    assert.equal(await page.locator('.display.frozen').count(), 1)
    assert.deepEqual(await pose(), frozenPose)
    await page.mouse.click(640, 400)
    await page.locator('.display.explore').waitFor()
    await page.locator('.map-host[data-camera-frozen="false"]').waitFor()
    assert.deepEqual(await pose(), frozenPose)
    await page.clock.fastForward(119000)
    assert.equal(await page.locator('.display.explore').count(), 1)
    await page.clock.fastForward(2000)
    await page.locator('.display.presenting').waitFor()
  })
  await scenario('touch-presentation', {width: 1280, height: 800}, fixture, async (page) => {
    await ready(page, '/?kiosk=true&tour=false&orbit=false', fixture.site.name)
    await page.locator('.display.presenting').waitFor()
    await page.touchscreen.tap(640, 400)
    await page.getByRole('button', {name: 'Resume presentation'}).waitFor()
    await page.getByRole('button', {name: 'Resume presentation'}).click()
    await page.locator('.display.presenting').waitFor()
  })
  await fetch(fixtureOrigin + '/control?flat=true', {method: 'POST'})
  await scenario('low-camera-angle', desktop, fixture, async (page) => {
    await ready(
      page,
      '/?kiosk=false&orbit=false&tour=false#map=16/57.782/14.162/-28/78',
      fixture.site.name,
    )
    const host = page.locator('.map-host')
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.cameraPitch) >= 77.9,
    )
    await page.mouse.move(960, 540)
    await page.mouse.down({button: 'right'})
    await page.mouse.move(960, 420, {steps: 12})
    await page.mouse.up({button: 'right'})
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.cameraPitch) >= 81.9,
    )
    assert.ok(Number(await host.getAttribute('data-camera-pitch')) <= 82.1)
    await page.waitForFunction(() => Number(location.hash.split('/').at(-1)) >= 81.9)
    await page.reload({waitUntil: 'domcontentloaded'})
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.cameraPitch) >= 81.9,
    )
  })
  await fetch(fixtureOrigin + '/control', {method: 'POST'})
  await scenario('continuous-orbit', desktop, fixture, async (page) => {
    await ready(
      page,
      '/?kiosk=true&orbit=false&tour=false#map=14/57.782/14.162/-28/40',
      fixture.site.name,
    )
    const host = page.locator('.map-host')
    await page.waitForFunction(
      () => document.querySelector('.map-host')?.dataset.cameraOrbit === 'true',
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    const bearing = Number(await host.getAttribute('data-camera-bearing'))
    const range = Number(await host.getAttribute('data-camera-range'))
    const bookmark = new URL(page.url()).hash
    await page.waitForFunction(
      (start) =>
        Math.abs(Number(document.querySelector('.map-host')?.dataset.cameraBearing) - start) > 0.25,
      bearing,
      {timeout: 15000},
    )
    assert.ok(Math.abs(Number(await host.getAttribute('data-camera-range')) - range) < 0.1)
    assert.equal(new URL(page.url()).hash, bookmark, 'Orbit must not rewrite a camera bookmark')
    await page.mouse.move(desktop.width / 2, desktop.height / 2)
    await page.mouse.wheel(0, -100)
    assert.equal(await host.getAttribute('data-camera-orbit'), 'true')
    await page.mouse.click(24, 80)
    await page.waitForFunction(
      () => document.querySelector('.map-host')?.dataset.cameraOrbit === 'false',
    )
    await page.locator('.display.explore').waitFor()
  })
  await scenario('smooth-focus', desktop, fixture, async (page) => {
    await ready(page, '/?orbit=false#map=14/57.782/14.162/-28/40', fixture.site.name)
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    const host = page.locator('.map-host')
    const range = Number(await host.getAttribute('data-camera-range'))
    await selectStation(page, ids[0])
    await page.waitForFunction(
      () => document.querySelector('.map-host')?.dataset.cameraFlight !== 'idle',
      undefined,
      {timeout: 10000},
    )
    await page.waitForFunction(
      (start) => {
        const d = document.querySelector('.map-host')?.dataset
        return d?.cameraFlight !== 'idle' && Number(d?.cameraRange) < start * 0.9
      },
      range,
      {timeout: 25000},
    )
    await page.mouse.move(desktop.width / 2, desktop.height / 2)
    await page.mouse.wheel(0, -100)
    await page.waitForFunction(
      () => document.querySelector('.map-host')?.dataset.cameraFlight === 'idle',
    )
  })
  await scenario('camera-tour', desktop, fixture, async (page) => {
    await ready(
      page,
      '/?kiosk=true&tour=false&orbit=false#map=14/57.782/14.162/-28/40',
      fixture.site.name,
    )
    await page.waitForFunction(
      () => document.querySelector('.map-host')?.dataset.cameraTour === 'overview',
    )
    assert.equal(new URL(page.url()).searchParams.get('selected'), null)
    await page.mouse.move(desktop.width / 2, desktop.height / 2)
    await page.mouse.wheel(0, -100)
    assert.equal(await page.locator('.display.presenting').count(), 1)
    await page.mouse.click(24, 80)
    await page.waitForFunction(
      () => document.querySelector('.map-host')?.dataset.cameraTour === 'off',
    )
    await page.getByRole('button', {name: 'Resume presentation'}).click()
    await page.locator('.map-host[data-camera-tour="overview"]').waitFor()
  })
  await fetch(fixtureOrigin + '/control?flat=true', {method: 'POST'})
  const followNodes = [
    {id: ids[0], kind: 'repeater', name: 'West', lat: 57.7826, lon: 14.1598, lastSeen: now},
    {id: ids[1], kind: 'repeater', name: 'Centre', lat: 57.7826, lon: 14.1618, lastSeen: now},
    {id: ids[2], kind: 'room', name: 'East', lat: 57.7834, lon: 14.1638, lastSeen: now},
  ]
  await scenario(
    'packet-follow-live',
    {width: 1024, height: 768},
    {...fixture, nodes: followNodes, links: [], observers: [], trafficEvents: []},
    async (page) => {
      let socket
      await page.routeWebSocket('**/live', (ws) => {
        socket = ws
      })
      await ready(
        page,
        '/?kiosk=true&quality=performance#map=15.7/57.7826/14.1618/-28/40',
        fixture.site.name,
      )
      await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
      await page.locator('.map-host[data-camera-tour="overview"]').waitFor()
      let sequence = 0
      const emit = () => {
        if (!socket) return
        const timestamp = Date.now()
        const hash = (++sequence).toString(16).padStart(16, '0')
        const packetRef = hash + '@' + Math.floor(timestamp / 30000)
        const first = {
          id: packetRef + ':first',
          packetRef,
          from: ids[0],
          to: ids[1],
          heardAt: timestamp,
          receivedAt: timestamp,
          payloadType: 4,
          confidence: 'inferred',
          metadata: {updatedAt: timestamp, sender: {id: ids[0], name: 'West', evidence: 'origin'}},
        }
        socket.send(
          JSON.stringify({
            type: 'traffic-events',
            generatedAt: timestamp,
            events: [
              first,
              {...first, id: packetRef + ':second', previousId: first.id, from: ids[1], to: ids[2]},
            ],
          }),
        )
      }
      emit()
      const timer = setInterval(emit, 1400)
      try {
        await page.locator('.map-host[data-camera-following="true"]').waitFor({timeout: 90000})
        assert.equal(new URL(page.url()).searchParams.get('selected'), null)
        const host = page.locator('.map-host')
        const range = Number(await host.getAttribute('data-camera-range'))
        const bookmark = new URL(page.url()).hash
        await page.waitForTimeout(300)
        assert.ok(Math.abs(Number(await host.getAttribute('data-camera-range')) - range) < 0.1)
        assert.equal(new URL(page.url()).hash, bookmark)
        await page.mouse.move(512, 384)
        await page.mouse.click(24, 80)
        await page
          .locator('.map-host[data-camera-following="false"][data-camera-tour="off"]')
          .waitFor()
      } finally {
        clearInterval(timer)
      }
    },
  )
  await fetch(fixtureOrigin + '/control', {method: 'POST'})
  await scenario('focus', desktop, fixture, async (page) => {
    await ready(
      page,
      `/?orbit=false&labels=true&traffic=true&kiosk=false&selected=${ids[0]}&terrain=false&bubbles=false&textScale=2&packetSize=12&linkMode=quality&packetFollow=false&historicalReplays=false`,
      fixture.site.name,
    )
    await page.locator('.station-bubble:not([hidden])').waitFor({timeout: 30000})
    await page.locator('.station-bubble').getByText('North repeater', {exact: true}).waitFor()
    await page.getByRole('button', {name: 'Settings', exact: true}).click()
    for (const name of ['World text size', 'Packet size', 'Terrain detail', 'Link display']) {
      assert.equal(await page.getByRole('combobox', {name}).count(), 0)
    }
    for (const name of [
      'Station bubbles',
      'Follow live packets during tours',
      'Historical packet highlights (last 24h)',
    ]) {
      assert.equal(await page.getByRole('checkbox', {name, exact: true}).count(), 0)
    }
    await page.locator('.map-host[data-text-scale="1.5"]').waitFor()
    await page.setViewportSize({width: 1280, height: 720})
    await page.locator('.map-host[data-text-scale="1"]').waitFor()
    assert.equal(
      await page.locator('.station-bubble').evaluate((bubble) => getComputedStyle(bubble).fontSize),
      '13px',
    )
    await page.setViewportSize(desktop)
    await page.locator('.map-host[data-text-scale="1.5"]').waitFor()
    await page.getByRole('button', {name: 'Close map settings'}).click()
    await page.waitForFunction(
      () =>
        Number(document.querySelector('.map-host')?.getAttribute('data-camera-range')) >= 50 &&
        Number(document.querySelector('.map-host')?.getAttribute('data-camera-range')) <= 1000 &&
        Number(document.querySelector('.map-host')?.getAttribute('data-station-count')) > 0,
      undefined,
      {timeout: 30000},
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
  })
  await scenario('presentation-4k', {width: 3840, height: 2160}, fixture, async (page) => {
    await ready(page, '/?kiosk=true&tour=false&quality=performance&theme=day', fixture.site.name)
    await page.locator('.map-host[data-text-scale="2"]').waitFor()
    assert.equal(await page.locator('.header, footer, .focus-card').count(), 0)
    await page.screenshot({path: resolve(output, 'presentation-4k.png')})
  })
  await scenario('region-picker', desktop, fixture, async (page) => {
    const regions = [
      {iata: 'JKG', displayName: 'Jönköpings län', lat: 57.5, lon: 14.4},
      {iata: 'STO', displayName: 'Stockholms län', lat: 59.8, lon: 17.9},
    ]
    await page.route('**/api/regions', (r) =>
      r.fulfill({json: {items: regions, defaultSelection: 'JKG', ready: true}}),
    )
    const requested = new Set()
    await page.route('**/api/snapshot?iata=*', (r) => {
      const scope = new URL(r.request().url()).searchParams.get('iata')
      requested.add(scope)
      return r.fulfill({json: {...fixture, site: {...fixture.site, name: scope}}})
    })
    await page.goto(base, {waitUntil: 'domcontentloaded'})
    await page.locator('.scene canvas').waitFor()
    await page.mouse.click(24, 80)
    await page.getByRole('button', {name: 'Select regions', exact: true}).click()
    await page.getByRole('dialog', {name: 'Select regions'}).waitFor()
    const all = page.locator('.region-all')
    const jkg = page.getByRole('button', {name: 'JKG Jönköpings län'})
    const sto = page.getByRole('button', {name: 'STO Stockholms län'})
    await all.click()
    assert.equal(await all.getAttribute('aria-pressed'), 'true')
    assert.equal(await jkg.getAttribute('aria-pressed'), 'true')
    assert.equal(await sto.getAttribute('aria-pressed'), 'true')
    await all.click()
    assert.equal(await all.getAttribute('aria-pressed'), 'false')
    assert.equal(await jkg.getAttribute('aria-pressed'), 'false')
    assert.equal(await sto.getAttribute('aria-pressed'), 'false')
    assert.equal(await page.getByRole('button', {name: 'Apply regions'}).isDisabled(), true)
    await jkg.click()
    await sto.click()
    await page.getByRole('button', {name: 'Apply regions'}).click()
    await page.locator('.display.presenting').waitFor()
    await page.waitForFunction(
      () => document.querySelector('.map-host')?.dataset.sky === 'gradient',
    )
    assert.ok(requested.has('JKG,STO'))
    await page.goto(new URL('/?iata=jkg', base).href, {waitUntil: 'domcontentloaded'})
    await page.locator('.scene canvas').waitFor()
    await page.mouse.click(24, 80)
    assert.equal(await page.getByRole('button', {name: 'Select regions', exact: true}).count(), 0)
    assert.ok(requested.has('JKG'))
    assert.equal(await page.locator('.map-host').getAttribute('data-sky'), 'gradient')
  })
  await scenario('mobile', {width: 390, height: 844}, fixture, async (page) => {
    await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', fixture.site.name)
  })
  await scenario('empty', {width: 1280, height: 720}, null, async (page) => {
    await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', 'MeshDisplay')
    await page.getByText('No mapped infrastructure yet.', {exact: false}).waitFor()
  })
  await scenario(
    'offline',
    {width: 1280, height: 720},
    {...fixture, source: 'offline'},
    async (page) => {
      await ready(page, '/?orbit=false&labels=true&traffic=true&kiosk=false', fixture.site.name)
      await page.getByText('OFFLINE', {exact: true}).waitFor()
    },
  )
} finally {
  await browser.close()
  await writeFile(
    resolve(output, 'manifest.json'),
    JSON.stringify(
      {
        results,
        failures,
        fixture: 'Deterministic Miniature browser assertions and application screenshots',
      },
      null,
      2,
    ),
  )
}
if (failures) process.exitCode = 1
