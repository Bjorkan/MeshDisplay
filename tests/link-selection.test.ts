import {expect, test} from 'bun:test'
import {selectLinks} from '../src/engine/traffic/linkSelection'
import type {Link} from '../src/shared/types'

const link = (id: string, from: string, to: string, time: number): Link => ({
  id,
  from,
  to,
  time,
  confidence: 'direct-advert',
})

test('focused links sort first and unfocused stay visible but dimmed', () => {
  const links = [link('1', 'a', 'b', 3), link('2', 'x', 'a', 1), link('3', 'y', 'z', 2)]
  const {visible, hiddenCount} = selectLinks(links, 'a', 10)
  expect(hiddenCount).toBe(0)
  expect(visible.slice(0, 2).every((l) => l.focused)).toBe(true)
  expect(visible[2]!.focused).toBe(false)
})

test('recurring packets group by pair and keep the latest evidence', () => {
  const links = [link('old', 'a', 'b', 1), link('new', 'b', 'a', 5), link('other', 'a', 'c', 3)]
  const {visible, hiddenCount} = selectLinks(links, undefined, 10)
  expect(visible).toHaveLength(2)
  expect(hiddenCount).toBe(0)
  const pair = visible.find((l) => l.link.id === 'new')
  expect(pair?.multiplicity).toBe(2)
})

test('the budget caps rendering and reports the overflow honestly', () => {
  const links = Array.from({length: 5}, (_, i) => link(String(i), `n${i}`, `m${i}`, i))
  const {visible, hiddenCount} = selectLinks(links, undefined, 2)
  expect(visible).toHaveLength(2)
  expect(hiddenCount).toBe(3)
})
