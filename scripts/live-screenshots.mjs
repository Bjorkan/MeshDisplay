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
      await page.waitForTimeout(5000)
      await page.screenshot({path: output + '/' + name + '.png', timeout: 20000})
      assert.deepEqual(errors, [], 'Browser errors')
      results.push({name, status: 'success'})
    } catch (error) {
      failed = true
      results.push({name, status: 'failure', error: String(error)})
      await page.screenshot({path: output + '/failed-' + name + '.png'}).catch(() => {})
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
