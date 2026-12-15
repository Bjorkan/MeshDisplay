import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {PNG} from 'pngjs'

const base = process.env.UI_BASE_URL || 'http://127.0.0.1:3000'
const output = process.env.UI_ARTIFACT_DIR || 'live-ui-artifacts'
await mkdir(output, {recursive: true})
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const regional = {width: 1920, height: 1080}
const detail = {width: 1280, height: 800}
const results = []
let dayLuminance

function mapLuminance(buffer) {
  const {width, height, data} = PNG.sync.read(buffer)
  let sum = 0
  let count = 0
  for (let y = Math.floor(height * 0.25); y < height * 0.75; y += 4) {
    for (let x = Math.floor(width * 0.15); x < width * 0.85; x += 4) {
      const i = (y * width + x) * 4
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
      count++
    }
  }
  return sum / count
}

const group = process.env.UI_VIEW_GROUP || 'all'
assert.ok(['all', 'overview', 'detail', 'appearance'].includes(group), 'Invalid capture view group')
let failed = false
try {
  for (const [name, viewport, hash, expectation, appearance] of [
    ['desktop', regional, '', 'stations'],
    ['vattern', detail, '11/57.876/14.196/-12/54', 'stations'],
    ['huskvarna', detail, '15/57.77797/14.27148/-28/57', 'sculptures'],
    ['woodland', detail, '17.8/57.7816/14.0611/-30/54', 'trees'],
    ['urban', detail, '17.8/57.7819/14.1704/-23/50', 'buildings'],
    ['station-focus', detail, '', 'focus'],
    ['kiosk', regional, '', 'stations'],
    ['mobile', {width: 390, height: 844}, '', 'stations'],
    ['dawn', detail, '13/57.792/14.283/-28/57', 'appearance', {theme: 'dawn'}],
    ['dusk', detail, '13/57.792/14.283/-28/57', 'appearance', {theme: 'dusk'}],
    ['day-reference', detail, '17/57.7819/14.1704/-23/50', 'appearance', {theme: 'day'}],
    ['night', detail, '17/57.7819/14.1704/-23/50', 'appearance', {theme: 'night'}],
    ['fog', detail, '15/57.792/14.283/-28/57', 'appearance', {weather: 'fog'}],
    ['cloudy', detail, '13/57.792/14.283/-28/57', 'appearance', {weather: 'cloudy'}],
    ['rain', detail, '17/57.7819/14.1704/-23/50', 'appearance', {weather: 'rain'}],
    [
      'snow',
      detail,
      '17.8/57.7816/14.0611/-30/54',
      'appearance',
      {weather: 'snow', season: 'winter'},
    ],
  ]) {
    const overview = ['desktop', 'kiosk', 'mobile'].includes(name)
    if (group === 'overview' && !overview) continue
    if (group === 'detail' && (overview || appearance)) continue
    if (group === 'appearance' && !appearance) continue
    const page = await browser.newPage({viewport})
    const errors = []
    const diagnostics = new Set()
    const requests = {tiles: 0, overtureResponses: 0, overtureErrors: 0}
    page.on('response', (response) => {
      if (!response.url().includes('overturemaps-extras-us-west-2')) return
      requests.overtureResponses++
      if (response.status() >= 400) requests.overtureErrors++
    })
    page.on('request', (req) => {
      if (/\/(\d+)\/(\d+)\/(\d+)\.(webp|pbf)/.test(req.url())) requests.tiles++
    })
    page.on('console', (m) => {
      if ((m.type() === 'warning' || m.type() === 'error') && diagnostics.size < 30)
        diagnostics.add(
          m
            .text()
            .replace(/https?:\/\/\S+/g, '[URL]')
            .slice(0, 300),
        )
    })
    page.on('pageerror', (error) => errors.push(error.message))
    const host = page.locator('.map-host')
    try {
      const url = new URL(base)
      // These captures verify the full terrain presentation. The default flat
      // profile is covered separately by deterministic city zoom regression.
      url.searchParams.set('quality', 'quality')
      // Only ordinary public UI preferences and camera bookmarks; no capture mode.
      if (name === 'kiosk') url.searchParams.set('kiosk', 'true')
      if (hash || expectation === 'focus') url.searchParams.set('orbit', 'false')
      if (hash) url.hash = 'map=' + hash
      for (const [key, value] of Object.entries(appearance || {})) url.searchParams.set(key, value)
      if (expectation === 'focus') {
        const response = await page.goto(base, {waitUntil: 'domcontentloaded'})
        assert.ok(response?.ok(), 'Document request failed')
        await page.getByText('CONNECTED', {exact: true}).waitFor({timeout: 90000})
        const snapshot = await (await page.request.get(base + '/api/snapshot')).json()
        const node = snapshot.nodes.find(
          (n) => n.kind === 'repeater' && Number.isFinite(n.lon) && Number.isFinite(n.lat),
        )
        assert.ok(node, 'Expected a mapped production repeater')
        url.searchParams.set('selected', node.id)
      }
      const response = await page.goto(url.href, {waitUntil: 'domcontentloaded'})
      assert.ok(response?.ok(), 'Document request failed')
      await page.getByText('CONNECTED', {exact: true}).waitFor({timeout: 90000})
      if (name === 'kiosk') await page.getByRole('button', {name: 'Exit kiosk'}).waitFor()
      if (expectation === 'focus') await page.locator('.focus-card').waitFor()
      await page.waitForFunction(
        ({expectation, zoom, appearance}) => {
          const h = document.querySelector('.world[data-terrain="ready"] .map-host')?.dataset
          if (!h || h.centerElevation == null || !Number.isFinite(Number(h.centerElevation)))
            return false
          if (zoom && Math.abs(Number(h.cameraZoom) - zoom) > 0.02) return false
          if (expectation === 'trees')
            return (
              Number(h.treeCount) >= 5 &&
              Number(h.treeCount) <= 1600 &&
              Number(h.treeScattered) >= 5
            )
          if (expectation === 'buildings')
            // Single OpenFreeMap wall system: walls plus street furniture.
            // Pitched roof geometry is verified deterministically in UI regression.
            return (
              Number(h.nearbyBuildings) > 0 &&
              Number(h.streetLamps) + Number(h.streetObjects) + Number(h.powerSupports) > 0
            )
          if (expectation === 'appearance') {
            if (!Object.entries(appearance).every(([key, value]) => h[key] === value)) return false
            if (
              appearance.theme === 'night' ||
              appearance.theme === 'day' ||
              appearance.weather === 'rain'
            ) {
              if (!(Number(h.nearbyBuildings) > 0)) return false
            }
            if (appearance.weather) {
              if (Number(h.weatherLayers) !== 1) return false
              if (appearance.weather === 'snow')
                return Number(h.weatherParticles) > 0 && Number(h.treeCount) >= 5
              if (appearance.weather === 'rain') return Number(h.weatherParticles) > 0
            }
            return true
          }
          if (
            expectation === 'focus' &&
            !(Number(h.cameraRange) >= 50 && Number(h.cameraRange) <= 300)
          )
            return false
          // Regional scale shows native markers; closer views must render sculptures.
          if (expectation === 'stations') return Number(h.stationMarkers) > 0
          if (expectation === 'sculptures') return Number(h.stationCount) > 0
          return Number(h.stationCount) > 0
        },
        {expectation, zoom: Number(hash.split('/')[0]), appearance},
        {timeout: 90000, polling: 250},
      )
      await page.evaluate(() => document.fonts.ready)
      const screenshot = await page.screenshot({
        path: output + '/' + name + '.png',
        timeout: 90000,
      })
      const luminance = mapLuminance(screenshot)
      if (name === 'day-reference') dayLuminance = luminance
      if (name === 'night') {
        assert.ok(
          dayLuminance !== undefined && luminance < dayLuminance * 0.75,
          'Night must visibly darken the map relative to the same daytime camera',
        )
      }
      const rendering = await host.evaluate((element) => ({...element.dataset}))
      assert.deepEqual(errors, [], 'Browser errors')
      assert.equal(requests.overtureErrors, 0, 'Production Overture HTTP errors')
      results.push({
        name,
        status: 'success',
        cameraHash: new URL(page.url()).hash,
        rendering,
        luminance,
        requests,
        diagnostics: [...diagnostics],
      })
      console.log('PASS:', name, rendering)
    } catch (error) {
      failed = true
      const rendering = await host
        .evaluate((h) => ({...h.dataset}), undefined, {timeout: 1000})
        .catch(() => null)
      console.error('FAIL:', name, String(error), rendering, [...diagnostics])
      results.push({
        name,
        status: 'failure',
        error: String(error),
        errors,
        rendering,
        requests,
        diagnostics: [...diagnostics],
      })
      await page
        .screenshot({path: output + '/failed-' + name + '.png', timeout: 60000})
        .catch(() => {})
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
  await writeFile(
    output + '/manifest.json',
    JSON.stringify({source: 'https://beacon.meshat.se', group, results}, null, 2),
  )
}
if (failed) process.exitCode = 1
