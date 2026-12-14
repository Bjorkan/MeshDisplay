import {expect, test} from 'bun:test'
import {visibleLabels} from '../src/engine/map/labels'

const viewport = {left: 0, top: 0, right: 200, bottom: 200}
const candidate = (id: string, left: number, priority = 0) => ({
  id,
  left,
  top: 20,
  right: left + 40,
  bottom: 40,
  priority,
})

test('selected station wins collisions regardless of input order', () => {
  const nodes = [candidate('a', 10), candidate('b', 20, 1), candidate('c', 100)]
  expect([...visibleLabels(nodes, viewport)]).toEqual(['b', 'c'])
  expect([...visibleLabels(nodes.reverse(), viewport)]).toEqual(['b', 'c'])
})

test('labels outside viewport and inside the spacing margin are suppressed', () => {
  expect([
    ...visibleLabels(
      [candidate('a', 10), candidate('b', 52), candidate('c', 54), candidate('d', 210)],
      viewport,
    ),
  ]).toEqual(['a', 'c'])
})
