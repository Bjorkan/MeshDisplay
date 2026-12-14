import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {chromium} from 'playwright'

const base = 'http://127.0.0.1:3000'
const output = 'live-ui-artifacts'
await mkdir(output, {recursive: true})
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const results = []
let failed = false
try {
  for (const [name, viewport, query] of [
    ['desktop', {width: 1920, height: 1080}, 'kiosk=false'],
    ['kiosk', {width: 1920, height: 1080}, 'kiosk=true'],
    ['mobile', {width: 390, height: 844}, 'kiosk=false'],
  ]) {
    const page = await browser.newPage({viewport, reducedMotion: 'reduce'})
    const errors = []
    const diagnostics = []
    page.on('console', (message) => {
      if (message.type() === 'warning' || message.type() === 'error') {
        diagnostics.push(
          message
            .text()
            .replace(/https?:\/\/\S+/g, '[URL]')
            .slice(0, 300),
        )
      }
    })
    page.on('pageerror', (error) => errors.push(error.message))
    try {
      const response = await page.goto(base + '/?orbit=false&labels=true&traffic=true&' + query)
      assert(response?.ok(), 'Document request failed')
      await page.waitForFunction(
        async () => {
          const response = await fetch('/api/snapshot', {cache: 'no-store'})
          if (!response.ok) return false
          const snapshot = await response.json()
          return (
            snapshot.source === 'connected' &&
            snapshot.nodes?.some((node) => Number.isFinite(node.lat) && Number.isFinite(node.lon))
          )
        },
        undefined,
        {timeout: 90000, polling: 3000},
      )
      await page.locator('.scene canvas').waitFor({state: 'visible', timeout: 30000})
      await page.evaluate(() => document.fonts.ready)
      const map = page.locator('.map-host')
      if (await map.count()) {
        await page.waitForFunction(
          () => {
            const host = document.querySelector('.map-host')
            return (
              Number(host?.getAttribute('data-station-count')) > 0 &&
              Number.isFinite(Number(host?.getAttribute('data-center-elevation'))) &&
              Number(host?.getAttribute('data-center-elevation')) !== 0
            )
          },
          undefined,
          {timeout: 90000},
        )
      }
      await page.waitForTimeout(5000)
      await page.screenshot({path: output + '/' + name + '.png', timeout: 45000})
      assert.deepEqual(errors, [], 'Browser errors')
      const rendering = (await map.count())
        ? await map.evaluate((host) => ({...host.dataset}))
        : null
      results.push({name, status: 'success', rendering, diagnostics})
    } catch (error) {
      failed = true
      console.error('FAIL:', name, String(error), diagnostics)
      results.push({name, status: 'failure', error: String(error), diagnostics})
      await page
        .screenshot({path: output + '/failed-' + name + '.png', timeout: 30000})
        .catch(() => {})
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
  await writeFile(
    output + '/manifest.json',
    JSON.stringify({source: 'https://beacon.meshat.se', results}, null, 2),
  )
}
if (failed) process.exitCode = 1
