import {expect, test} from 'bun:test'
import {formatDistanceKm, formatRelativeTime, roleLabel} from '../src/shared/format'

test('relative times stay readable across scales', () => {
  const now = 1_700_000_000_000
  expect(formatRelativeTime(now, now - 1000)).toBe('just now')
  expect(formatRelativeTime(now, now - 5 * 60000)).toBe('5 min ago')
  expect(formatRelativeTime(now, now - 2 * 3600000)).toBe('2 h ago')
  expect(formatRelativeTime(now, now - 3 * 86400000)).toBe('3 d ago')
  expect(formatRelativeTime(now, null)).toBe('never')
  expect(formatRelativeTime(now, 0)).toBe('never')
  expect(formatRelativeTime(now, now + 60000)).toBe('just now')
})

test('distances use metres below one kilometre', () => {
  expect(formatDistanceKm(0.05)).toBe('50 m')
  expect(formatDistanceKm(12.34)).toBe('12.3 km')
  expect(formatDistanceKm(150)).toBe('150 km')
  expect(formatDistanceKm(Number.NaN)).toBe('—')
})

test('roles have plain-language labels', () => {
  expect(roleLabel('repeater')).toBe('Repeater')
  expect(roleLabel('room')).toBe('Room server')
  expect(roleLabel('observer')).toBe('Observer')
  expect(roleLabel('mystery')).toBe('Radio node')
})
