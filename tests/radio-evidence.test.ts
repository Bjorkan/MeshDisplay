import {expect, test} from 'bun:test'
import {eventProgress, liveEvents, markerFor, receptionRelation} from '../src/shared/radio'
import type {Link, Reception} from '../src/shared/types'
import {selectLinks} from '../src/engine/traffic/linkSelection'

// Synthetic RF-01 metadata. Shared hashes identify a Beacon packet summary;
// every observation keeps its own receiver, identifier, and reception time.
const now = Date.UTC(2026, 0, 15, 15)
const a = 'aa'.repeat(32)
const b = 'bb'.repeat(32)
const c = 'cc'.repeat(32)
const outside = 'dd'.repeat(32)
const mapped = new Set([a, b, c])
const advert: Reception = {
  id: 1,
  packetHash: 'ab'.repeat(8),
  time: now - 1000,
  live: true,
  observerId: b,
  senderId: a,
  kind: 4,
  route: 'F',
  hops: 0,
  rssi: -86,
  snr: 5,
  lastHop: null,
}
const inferred: Reception = {...advert, id: 2, observerId: c, hops: 2, lastHop: 'aaaa'}
const reverse: Reception = {
  ...advert,
  id: 3,
  packetHash: 'ba'.repeat(8),
  senderId: b,
  observerId: a,
  time: now - 500,
}
const unknown: Reception = {...advert, id: 4, senderId: null, lastHop: 'aaaa'}
const old: Reception = {...advert, id: 5, time: now - 86400000}
const neighbor: Link = {
  id: 'nb:' + b + ':' + a,
  from: a,
  to: b,
  confidence: 'neighbor-report',
  time: now - 2500,
}

test('direct, inferred, unknown and out-of-radius observations keep evidenced endpoints', () => {
  expect(receptionRelation(advert, mapped)).toMatchObject({
    from: a,
    to: b,
    confidence: 'direct-advert',
  })
  expect(receptionRelation(inferred, mapped)).toMatchObject({
    from: a,
    to: c,
    confidence: 'inferred',
  })
  expect(receptionRelation({...advert, hopsKnown: false}, mapped)?.confidence).toBe('inferred')
  expect(receptionRelation({...advert, lastHop: 'bbbb'}, mapped)?.confidence).toBe('inferred')
  for (const r of [
    unknown,
    {...advert, senderId: outside},
    {...advert, observerId: outside},
    {...advert, observerId: a},
  ]) {
    expect(receptionRelation(r, mapped)).toBeNull()
  }
  expect(advert.packetHash).toBe(inferred.packetHash)
  const observations = [advert, inferred].map((r) => receptionRelation(r, mapped)!)
  expect(observations.map((l) => [l.from, l.to])).toEqual([
    [a, b],
    [a, c],
  ])
})

test('grouped pair retains direction, provenance, time and confidence of every record', () => {
  const links = [advert, inferred, reverse, old].map((r) => receptionRelation(r, mapped)!)
  links.push(neighbor)
  const {visible} = selectLinks(links, b)
  const pair = visible[0]!
  expect(visible).toHaveLength(2)
  expect(pair.link.id).toBe(String(reverse.id))
  expect(pair.multiplicity).toBe(4)
  expect(
    pair.evidence.map(({from, to, source, time, confidence}) => [
      from,
      to,
      source,
      time,
      confidence,
    ]),
  ).toEqual([
    [a, b, 'reception', advert.time, 'direct-advert'],
    [b, a, 'reception', reverse.time, 'direct-advert'],
    [a, b, 'reception', old.time, 'direct-advert'],
    [a, b, 'neighbor-list', neighbor.time, 'neighbor-report'],
  ])
})

test('only an unexpired live reception starts its own pulse or directional marker', () => {
  const rows = [
    advert,
    unknown,
    old,
    {...reverse, time: now + 1},
    {...inferred, live: false},
    {...reverse, live: undefined},
  ]
  const events = liveEvents(rows, now)
  expect([...events.markers.keys()]).toEqual(['1'])
  expect(events.pulses.map((p) => p.receptionId)).toEqual([4])
  expect(events.pulses[0]!.kind).toBe('observer-pulse')
  expect(eventProgress(events.pulses[0]!, now)).toBe(0.5)
  const pair = selectLinks([receptionRelation(advert, mapped)!, neighbor], undefined).visible[0]!
  const marker = markerFor(pair.link, events.markers)!
  expect(marker).toMatchObject({
    receptionId: 1,
    senderId: a,
    observerId: b,
    heardAt: advert.time,
    packetHash: advert.packetHash,
  })
  expect(eventProgress(marker, now)).toBeCloseTo(1000 / 3500)
  expect(eventProgress(marker, marker.expiresAt)).toBeNull()
  expect(eventProgress(marker, marker.heardAt - 1)).toBeNull()
  expect(markerFor({...pair.link, to: a}, events.markers)).toBeUndefined()
  expect(markerFor({...pair.link, time: old.time}, events.markers)).toBeUndefined()
  expect(
    markerFor(
      {...neighbor, confidence: 'neighbor-report', id: '1', source: 'neighbor-list'},
      events.markers,
    ),
  ).toBeUndefined()
})

test('a same-pair burst can retain each observation while rendering one representative', () => {
  const rows = Array.from({length: 100}, (_, i) => ({...advert, id: i + 1, time: now - 100 + i}))
  const links = rows.map((r) => receptionRelation(r, mapped)!)
  const {visible} = selectLinks(links, undefined)
  expect(visible).toHaveLength(1)
  expect(visible[0]!.multiplicity).toBe(100)
  expect(markerFor(visible[0]!.link, liveEvents(rows, now).markers)?.receptionId).toBe(100)
})
