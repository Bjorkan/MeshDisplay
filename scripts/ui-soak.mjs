import assert from 'node:assert/strict'
import {appendFile, mkdir, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from 'playwright'

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:3000'
const output = resolve(process.env.UI_ARTIFACT_DIR || 'ui-soak-artifacts')
const duration = Number(process.env.UI_SOAK_DURATION_MS || 8 * 60 * 60 * 1000)
const interval = Number(process.env.UI_SOAK_INTERVAL_MS || 10000)
const reconnectInterval = Number(process.env.UI_SOAK_RECONNECT_MS || 300000)
assert.ok(
  Number.isFinite(duration) && duration >= 10000 && duration <= 86400000,
  'Invalid soak duration',
)
assert.ok(
  Number.isFinite(interval) && interval >= 1000 && interval <= 60000,
  'Invalid sample interval',
)
assert.ok(
  Number.isFinite(reconnectInterval) && reconnectInterval >= 0,
  'Invalid reconnect interval',
)
await mkdir(output, {recursive: true})
const samplesPath = resolve(output, 'samples.ndjson')
await writeFile(samplesPath, '')
const browser = await chromium.launch({
  headless: true,
  args:
    process.env.UI_SOAK_SOFTWARE === 'true'
      ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : [],
})
const context = await browser.newContext({viewport: {width: 1920, height: 1080}})
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
let socket
let upstream
let connections = 0
let reconnects = 0
let errors = 0
let samples = 0
let lastFrame = -1
let frameAt = Date.now()
let lastReconnect = Date.now()
let reconnectExpected = 0
let maxHeap = 0
let maxCache = 0
let minHeap = Infinity
let result = 'failed'
const startedAt = Date.now()

// No radio writes, synthetic traffic or private text. Forward the actual
// production WebSocket, with occasional controlled disconnects on this client.
await page.routeWebSocket('**/live', (ws) => {
  socket = ws
  upstream = ws.connectToServer()
  connections++
})
page.on('pageerror', () => errors++)
try {
  const url = new URL(base)
  url.searchParams.set('kiosk', 'true')
  url.searchParams.set('tour', 'true')
  url.searchParams.set('publicChat', 'false')
  url.searchParams.set('quality', process.env.UI_SOAK_QUALITY || 'performance')
  const response = await page.goto(url.href, {waitUntil: 'domcontentloaded', timeout: 60000})
  assert.ok(response?.ok(), 'Production document unavailable')
  await page.locator('.display.presenting .map-host canvas').waitFor({timeout: 60000})
  await page.waitForFunction(
    () => Number(document.querySelector('.map-host')?.dataset.renderedFrames) > 0,
    undefined,
    {timeout: 60000},
  )
  frameAt = Date.now()
  lastReconnect = frameAt
  const deadline = frameAt + duration
  while (Date.now() < deadline) {
    const state = await page.locator('.map-host').evaluate((host) => {
      const d = host.dataset
      const number = (key) => Number(d[key] || 0)
      const gl = host.querySelector('canvas')?.getContext('webgl2')
      return {
        frames: number('renderedFrames'),
        tour: d.cameraTour,
        flight: d.cameraFlight,
        range: number('cameraRange'),
        drawCalls: number('drawCalls'),
        geometries: number('gpuGeometries'),
        textures: number('gpuTextures'),
        chunks: number('miniatureChunks'),
        cache: number('miniatureCached') + number('miniatureStaged'),
        models: number('packetModels'),
        pulses: number('packetPulses'),
        labels: number('packetLabels'),
        reactions: number('nodeReactions'),
        chrome: document.querySelectorAll('.header, footer, .focus-card').length,
        contextLost: !gl || gl.isContextLost(),
      }
    })
    const heap = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    const at = Date.now()
    const sample = {
      elapsedMs: at - startedAt,
      ...state,
      heapBytes: heap.usedSize,
      domNodes: dom.nodes,
      listeners: dom.jsEventListeners,
      errors,
      connections,
      reconnects,
    }
    await appendFile(samplesPath, JSON.stringify(sample) + '\n')
    samples++
    maxHeap = Math.max(maxHeap, heap.usedSize)
    minHeap = Math.min(minHeap, heap.usedSize)
    maxCache = Math.max(maxCache, state.cache)
    if (state.frames !== lastFrame) {
      frameAt = at
      lastFrame = state.frames
    }
    assert.equal(errors, 0, 'Uncaught browser errors')
    assert.equal(state.chrome, 0, 'Unexpected permanent product UI')
    assert.equal(state.contextLost, false, 'WebGL context lost')
    assert.ok(at - frameAt < 60000, 'Renderer has not advanced in 60 seconds')
    assert.ok(state.cache <= 64 && state.chunks <= 25, 'Terrain budget exceeded')
    assert.ok(
      state.models <= 24 && state.pulses <= 128 && state.labels <= 8 && state.reactions <= 24,
      'Traffic budget exceeded',
    )
    assert.ok(Number.isFinite(state.range) && state.range > 0, 'Invalid camera pose')
    if (reconnectExpected && at - lastReconnect > 15000)
      assert.ok(connections >= reconnectExpected, 'Live reconnect deadline exceeded')
    if (
      reconnectInterval &&
      at - lastReconnect >= reconnectInterval &&
      deadline - at >= 15000 &&
      socket
    ) {
      lastReconnect = at
      reconnects++
      reconnectExpected = connections + 1
      // Both sides are explicitly closed; client reconnects through its own lifecycle.
      socket.close({code: 1012, reason: 'Soak reconnect'})
      upstream?.close({code: 1012, reason: 'Soak reconnect'})
      socket = undefined
      upstream = undefined
    }
    await delay(Math.min(interval, Math.max(0, deadline - Date.now())))
  }
  assert.ok(connections > 0, 'No live connection was observed')
  if (reconnects) assert.ok(connections >= reconnectExpected, 'Live reconnect failed')
  result = 'passed'
} finally {
  await writeFile(
    resolve(output, 'summary.json'),
    JSON.stringify(
      {
        result,
        durationMs: Date.now() - startedAt,
        samples,
        errors,
        connections,
        reconnects,
        maxCache,
        minHeapBytes: Number.isFinite(minHeap) ? minHeap : null,
        maxHeapBytes: maxHeap,
        note: 'Heap extrema are observations, not proof of a leak or of leak-free operation. Inspect time series and hardware.',
      },
      null,
      2,
    ),
  )
  await browser.close()
}
