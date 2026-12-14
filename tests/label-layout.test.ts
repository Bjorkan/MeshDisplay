import {expect, test} from 'bun:test'
import {
  formatDistanceKm,
  labelPriority,
  layoutLabels,
  type PlacedLabel,
} from '../src/engine/labels/layout'

test('priority orders selected, related, active and rest', () => {
  const related = new Set(['r'])
  const active = new Set(['a'])
  expect(labelPriority('s', 's', related, active)).toBe(0)
  expect(labelPriority('r', 's', related, active)).toBe(1)
  expect(labelPriority('a', 's', related, active)).toBe(2)
  expect(labelPriority('x', 's', related, active)).toBe(3)
  expect(labelPriority('a', undefined, related, active)).toBe(2)
  expect(labelPriority('x', undefined, related, active)).toBe(3)
})

test('colliding labels defer to priority and the render budget caps output', () => {
  const at = (id: string, x: number, priority: 0 | 1 | 2 | 3): PlacedLabel => ({
    id,
    x,
    y: 300,
    priority,
  })
  const clash = layoutLabels([at('low', 400, 3), at('high', 400, 0)], new Set(), 4, 1920, 1080)
  expect([...clash]).toEqual(['high'])
  const budgeted = layoutLabels(
    [at('c', 800, 3), at('b', 600, 1), at('a', 400, 0)],
    new Set(),
    2,
    1920,
    1080,
  )
  expect([...budgeted].sort()).toEqual(['a', 'b'])
})

test('hysteresis keeps previously visible labels on ties', () => {
  const at = (id: string): PlacedLabel => ({id, x: 400, y: 300, priority: 3})
  const first = layoutLabels([at('a'), at('b')], new Set(), 1, 1920, 1080)
  expect([...first]).toEqual(['a'])
  const second = layoutLabels([at('a'), at('b')], first, 1, 1920, 1080)
  expect([...second]).toEqual(['a'])
})

test('distances format compactly in kilometres', () => {
  expect(formatDistanceKm(860)).toBe('0.9 km')
  expect(formatDistanceKm(118000)).toBe('118 km')
})
