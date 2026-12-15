import {expect, test} from 'bun:test'
import {
  aggregateSignals,
  decorateLinks,
  measuredSender,
  type SignalRow,
} from '../backend/linkQuality'
import {linkTrafficTime, qualityColor, QUALITY_WINDOW_MS} from '../src/shared/linkQuality'
import type {Link} from '../src/shared/types'

const A = 'aa'.repeat(32)
const B = 'bb'.repeat(32)
const C = 'cc'.repeat(32)
const now = 1800000000000
const ids = new Set([A, B, C])
const resolve = (id: string) => ({a: A, b: B, c: C})[id as 'a' | 'b' | 'c']
const row = (extra: Partial<SignalRow> = {}): SignalRow => ({
  id: 1,
  observerId: C,
  time: now - 100,
  kind: 4,
  route: 'F',
  hops: 0,
  hashSize: 1,
  rssi: -100,
  snr: 6,
  senderId: A,
  lastHop: null,
  packetHash: 'packet',
  resolvedPath: null,
  ...extra,
})
const link = (from: string, to: string): Link => ({
  id: from + to,
  from,
  to,
  time: now - 100,
  confidence: 'inferred',
})

test('only the final radio hop receives observer signal, never an earlier relay leg', () => {
  const relay = row({
    hops: 2,
    hashSize: 3,
    resolvedPath: JSON.stringify([
      ['high', 'a'],
      ['high', 'b'],
    ]),
  })
  expect(measuredSender(relay, resolve)).toBe(B)
  expect(measuredSender({...relay, hashSize: 1}, resolve)).toBeNull()
  expect(measuredSender({...relay, kind: 9}, resolve)).toBeNull()
  expect(
    measuredSender(
      {
        ...relay,
        resolvedPath: JSON.stringify([
          ['high', 'a'],
          ['ambiguous', 'b'],
        ]),
      },
      resolve,
    ),
  ).toBeNull()
  const signals = aggregateSignals([relay], resolve, ids, now)
  const result = decorateLinks([link(A, B), link(B, C)], signals, [], ids, now)
  expect(result.links[0].quality?.snr).toBeNull()
  expect(result.links[1].quality?.snr).toBe(6)
})

test('24h directional averages preserve zero, exclude stale samples and pool both directions only in quality mode', () => {
  const rows = [
    row(),
    row({snr: 0, rssi: null}),
    row({snr: -3, senderId: C, observerId: A}),
    row({snr: -20, time: now - QUALITY_WINDOW_MS - 1}),
  ]
  const result = decorateLinks(
    [link(A, C)],
    aggregateSignals(rows, resolve, ids, now),
    [],
    ids,
    now,
  )
  expect(result.links[0].quality).toMatchObject({
    snr: 3,
    rssi: -100,
    samples: 2,
    direction: 'directed',
  })
  expect(result.qualityLinks).toHaveLength(1)
  expect(result.qualityLinks[0].quality).toMatchObject({snr: 1, samples: 3, direction: 'combined'})
  expect(linkTrafficTime(result.qualityLinks[0])).toBe(now - 100)
})

test('neighbor fallback is not an average and never invents a traffic pulse', () => {
  const n = {observerId: A, peerId: B, time: now - 1000, snr: 0}
  const result = decorateLinks(
    [],
    new Map(),
    [n, {...n, time: now - QUALITY_WINDOW_MS - 1, snr: 12}],
    ids,
    now,
  )
  expect(result.qualityLinks[0].quality).toMatchObject({
    snr: 0,
    samples: 0,
    source: 'neighbor',
    direction: 'unknown',
  })
  expect(linkTrafficTime(result.qualityLinks[0])).toBeNull()
  expect(qualityColor(7)).toBe('#619e5b')
  expect(qualityColor(-11)).toBe('#c75d50')
  expect(qualityColor(null)).toBe('#9c9b91')
  expect(qualityColor(0)).not.toBe(qualityColor(null))
})
