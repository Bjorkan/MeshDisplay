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
    reducedMotion:
      name === 'miniature-city-pan' || name.startsWith('retro-assets-')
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
  if (snapshot) await page.route('**/api/snapshot', (route) => route.fulfill({json: snapshot}))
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
async function ready(page, path, title) {
  const url = new URL(path, base)
  if (!url.searchParams.has('quality')) url.searchParams.set('quality', 'quality')
  const response = await page.goto(url.href, {waitUntil: 'domcontentloaded', timeout: 30000})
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
  await scenario('performance-city-pan', {width: 1280, height: 800}, cityFixture, async (page) => {
    await ready(
      page,
      '/?quality=performance&orbit=false#map=14/57.782/14.162/-28/40',
      fixture.site.name,
    )
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    const host = page.locator('.map-host')
    await page.waitForFunction(() => {
      const h = document.querySelector('.map-host')?.dataset
      return (
        h?.quality === 'performance' &&
        h.treeCount === '0' &&
        h.roofCount === '0' &&
        h.terrainDrapeSize === '512' &&
        h.terrainMeshSize === '128' &&
        Number(h.centerElevation) > 0
      )
    })
    const metrics = await measureCityNavigation(page)
    await writeFile(resolve(output, 'performance-city-pan.json'), JSON.stringify(metrics, null, 2))
    console.log('City pan metrics:', metrics)
    // SwiftShader CI is a functional regression environment, not target GPU hardware.
    // Opt into a hard latency budget when running on a calibrated machine.
    if (process.env.UI_MAX_PAN_GAP_MS) {
      assert.ok(metrics.maxGapMs < Number(process.env.UI_MAX_PAN_GAP_MS), 'City pan froze')
    }
    assert.equal(await host.getAttribute('data-quality'), 'performance')
    assert.equal(await page.locator('.world').getAttribute('data-terrain'), 'ready')
    assert.equal(await host.getAttribute('data-terrain-drape-size'), '512')
    assert.equal(await host.getAttribute('data-terrain-mesh-size'), '128')
  })

  await fetch(fixtureOrigin + '/control?dense=true', {method: 'POST'})
  await scenario('miniature-city-pan', {width: 1280, height: 800}, cityFixture, async (page) => {
    await ready(
      page,
      '/?engine=miniature&quality=performance&orbit=false#map=14/57.782/14.162/-28/40',
      fixture.site.name,
    )
    const host = page.locator('.map-host')
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
    await page.waitForFunction(
      () => {
        const h = document.querySelector('.map-host')?.dataset
        return (
          h?.engine === 'miniature' &&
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
    assert.equal(await host.getAttribute('data-terrain-drape-size'), '128')
    assert.equal(await host.getAttribute('data-terrain-mesh-size'), '32')
    assert.ok(metrics.cachedChunks <= 64)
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
    await page.getByRole('combobox', {name: 'Select station'}).selectOption(cityNodes[20].id)
    await page.locator('.focus-card').waitFor()
    await page.getByRole('button', {name: 'Settings', exact: true}).click()
    await page.getByRole('combobox', {name: 'Link display'}).selectOption('quality')
    await page.getByText('Network quality · SNR', {exact: false}).waitFor()
    await page.getByRole('region', {name: 'Connection quality'}).waitFor()
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.linkCount) > 0,
    )
    await page.getByRole('combobox', {name: 'Map engine'}).selectOption('native')
    await page.waitForFunction(() => !document.querySelector('.miniature-host'))
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 45000})
  })

  await fetch(fixtureOrigin + '/control', {method: 'POST'})
  // Real production-app screenshots, not standalone model previews. Keep
  // all three node sculptures close together on a deterministic flat DEM
  // so the authored cable layout is visible and independently verifiable.
  for (const engine of ['miniature', 'native']) {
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
      'retro-assets-' + engine,
      {width: 1280, height: 800},
      closeFixture,
      async (page) => {
        let phase = 0
        let sentPhase = 0
        let trafficEvents = []
        await page.route('**/api/snapshot', (route) => {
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
          '/?engine=' +
            engine +
            '&quality=quality&orbit=false&packetSize=12#map=16.3/57.78005/14.16028/-55/40',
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
        await page.screenshot({path: resolve(output, 'retro-stations-' + engine + '.png')})
        phase = 1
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
        await page.screenshot({path: resolve(output, 'retro-packets-' + engine + '.png')})
        const metrics = await page.locator('.map-host').evaluate((host) => ({...host.dataset}))
        await writeFile(
          resolve(output, 'retro-assets-' + engine + '.json'),
          JSON.stringify(metrics, null, 2),
        )
        await page.getByRole('button', {name: 'Settings', exact: true}).click()
        await page.getByRole('combobox', {name: 'Packet animation'}).selectOption('off')
        await page.waitForFunction(
          () => {
            const h = document.querySelector('.map-host')?.dataset
            return h?.packetModels === '0' && h.packetPulses === '0' && Number(h.linkCount) >= 2
          },
          undefined,
          {timeout: 10000},
        )
        await page.getByRole('combobox', {name: 'Packet animation'}).selectOption('pulse')
        phase = 2
        await page.waitForFunction(
          () => {
            const h = document.querySelector('.map-host')?.dataset
            return h?.packetModels === '0' && Number(h.packetPulses) >= 2
          },
          undefined,
          {timeout: 35000},
        )
      },
    )
  }
  await fetch(fixtureOrigin + '/control', {method: 'POST'})

  await scenario('landmark', {width: 1280, height: 800}, fixture, async (page) => {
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
      // The verified observer association renders one accessory next to the depot.
      await page.locator('[data-station-accessory="1"]').waitFor()
      // Internal pixel assertion only; no synthetic image is written or uploaded.
      // Software WebGL can be slow; retain the actual pixel gate without taking a redundant shot.
      const until = Date.now() + 90000
      let pixels = 0
      do {
        pixels = roofPixels(await page.screenshot({timeout: 60000, animations: 'disabled'}))
        if (pixels < 100) await page.waitForTimeout(150)
      } while (pixels < 100 && Date.now() < until)
      assert.ok(pixels >= 100, 'Expected a rendered plum roof above the landmark anchor')
      await page.evaluate(() => (location.hash = 'map=10/57.78005/14.16028/-28/52'))
      await page.locator('[data-landmark-count="0"]').waitFor()
      assert.equal(await page.getByRole('link', {name: /Fixture observatory/}).count(), 0)
    } finally {
      await fetch(fixtureOrigin + '/control', {method: 'POST'})
    }
  })
  await scenario('environment-layers', {width: 1280, height: 800}, fixture, async (page) => {
    await ready(page, '/?orbit=false#map=17/57.7833/14.15698/-28/52', fixture.site.name)
    await page.locator('.world[data-terrain="ready"]').waitFor({timeout: 30000})
    await page.waitForFunction(
      () => {
        const h = document.querySelector('.map-host')?.dataset
        return (
          Number(h?.treeCount) >= 5 && Number(h?.treeCount) <= 1600 && Number(h?.treeScattered) >= 5
        )
      },
      undefined,
      {timeout: 30000},
    )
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
    await page.evaluate(() => (location.hash = 'map=16/57.7808/14.1647/-28/52'))
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.waterPieces) > 0,
      undefined,
      {timeout: 30000},
    )
    await page.evaluate(() => (location.hash = 'map=17/57.7808/14.1609/-28/52'))
    await page.waitForFunction(
      () => Number(document.querySelector('.map-host')?.dataset.roofCount) > 0,
      undefined,
      {timeout: 30000},
    )
  })
  await scenario('native-appearance', {width: 1280, height: 800}, fixture, async (page) => {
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
    await page.getByRole('button', {name: 'Settings', exact: true}).click()
    await page.getByRole('region', {name: 'Map settings'}).waitFor()
    const lighting = page.getByRole('combobox', {name: 'Lighting theme'})
    const weather = page.getByRole('combobox', {name: 'Illustrative weather'})
    const season = page.getByRole('combobox', {name: 'Vegetation season'})
    await lighting.selectOption('dawn')
    await page.locator('.map-host[data-theme="dawn"]').waitFor()
    await lighting.selectOption('dusk')
    await page.locator('.map-host[data-theme="dusk"]').waitFor()
    await lighting.selectOption('night')
    await page.locator('.map-host[data-theme="night"]').waitFor()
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
    }
    await weather.selectOption('clear')
    await page.locator('.map-host[data-weather="clear"][data-weather-layers="0"]').waitFor()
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
  await scenario('desktop', desktop, fixture, async (page) => {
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
    // Overview scale shows native markers for every station; sculptures
    // appear only when their projected extent warrants a GLB LOD.
    await page.waitForFunction(
      () =>
        Number(
          document.querySelector('[data-station-markers]')?.getAttribute('data-station-markers'),
        ) > 0,
    )
    await page.waitForFunction(
      () =>
        Number(document.querySelector('[data-link-count]')?.getAttribute('data-link-count')) > 0,
    )
    await page.getByRole('button', {name: /fullscreen/i}).waitFor()
    await page.locator('.native-attribution .maplibregl-ctrl-attrib').waitFor()
    await page.locator('.header').waitFor({state: 'visible'})
    await page.getByRole('button', {name: 'Activity', exact: true}).click()
    await page.locator('.activity').waitFor({state: 'visible'})
    await page.getByRole('button', {name: 'Close radio activity'}).click()
    await page.locator('footer').waitFor({state: 'visible'})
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
    await page.getByRole('combobox', {name: 'Select station'}).selectOption(ids[0])
    await page.locator('.focus-card').waitFor()
    await page.getByRole('heading', {name: 'North repeater', exact: true}).waitFor()
  })
  await scenario('kiosk', desktop, fixture, async (page) => {
    await ready(page, '/?kiosk=true&orbit=false&labels=true&traffic=true', fixture.site.name)
    await page.getByRole('button', {name: 'Exit kiosk'}).waitFor()
    assert.equal(await page.getByRole('button', {name: 'labels', exact: true}).count(), 0)
    // Idle hides secondary controls, but exiting kiosk must remain possible.
    await page.waitForTimeout(6000)
    await page.locator('.display.idle').waitFor()
    await page.getByRole('button', {name: 'Exit kiosk'}).click()
    await page.getByRole('button', {name: 'labels', exact: true}).waitFor()
  })
  await scenario('focus', desktop, fixture, async (page) => {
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
        fixture: 'Deterministic browser assertions; no published screenshots',
      },
      null,
      2,
    ),
  )
}
if (failures) process.exitCode = 1
