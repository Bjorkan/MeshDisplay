import {expect, test} from 'bun:test'
import {daylightAt, localHour, validTimeZone, themeSchema} from '../src/shared/appearance'

test('automatic lighting follows a continuous local-time cycle and supports explicit locks', () => {
  expect(themeSchema.parse('auto')).toBe('auto')
  expect(daylightAt('auto', 0)).toBe(0)
  expect(daylightAt('auto', 6)).toBe(0)
  expect(daylightAt('auto', 7)).toBe(0.5)
  expect(daylightAt('auto', 8)).toBe(1)
  expect(daylightAt('auto', 18)).toBe(1)
  expect(daylightAt('auto', 19)).toBe(0.5)
  expect(daylightAt('auto', 20)).toBe(0)
  expect(daylightAt('auto', 23.99)).toBe(0)
  expect(daylightAt('day', 0)).toBe(1)
  expect(daylightAt('night', 12)).toBe(0)
})

test('configured local time includes daylight saving and midnight', () => {
  expect(validTimeZone('Europe/Stockholm')).toBe(true)
  expect(validTimeZone('Invalid/Zone')).toBe(false)
  expect(localHour(Date.UTC(2026, 0, 15, 11), 'Europe/Stockholm')).toBe(12)
  expect(localHour(Date.UTC(2026, 6, 15, 11), 'Europe/Stockholm')).toBe(13)
  expect(localHour(Date.UTC(2026, 6, 15, 22), 'Europe/Stockholm')).toBe(0)
})
