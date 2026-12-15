import {expect, test} from 'bun:test'
import type {Node, Snapshot} from '../src/shared/types'
import {CameraDirector, type TourStop} from '../src/engine/miniature/cameraDirector'

const TEST_NOW = 100000000
const node = (id: string, kind: string): Node => ({
  id,
  kind,
  name: id,
  lat: 57.7,
  lon: 14.2,
  lastSeen: TEST_NOW,
})

function data(nodes: Node[]) {
  return {nodes, trafficEvents: []} as unknown as Snapshot
}

function next(director: CameraDirector, snapshot: Snapshot): TourStop | undefined {
  for (let i = 0; i < 1500; i++) {
    const stop = director.advance(100, snapshot, undefined, false, TEST_NOW)
    if (stop) return stop
  }
}

test('the director alternates actual infrastructure types and returns to overview', () => {
  const d = new CameraDirector()
  const snapshot = data([node('a', 'repeater'), node('b', 'room_server'), node('c', 'observer')])
  for (const id of ['a', 'b', 'c']) {
    expect(next(d, snapshot)).toMatchObject({kind: 'station', nodeId: id})
    expect(d.subject).toBeUndefined()
    expect(d.advance(100, snapshot, undefined, false, TEST_NOW)).toBeUndefined()
    d.complete(true)
    expect(d.subject).toBe(id)
    expect(d.state).toBe('showcase')
  }
  expect(next(d, snapshot)).toEqual({kind: 'overview'})
  d.complete(true)
  expect(d.state).toBe('overview')
})

test('associated observers use real primary coordinates; missing positions are never invented', () => {
  const d = new CameraDirector()
  const primary = node('a', 'repeater')
  const observer = {...node('b', 'observer'), assoc: 'a', lat: null, lon: null}
  const missing = {...node('c', 'room'), lat: null}
  const snapshot = data([primary, observer, missing])
  expect(next(d, snapshot)).toMatchObject({nodeId: 'a'})
  d.complete(true)
  expect(next(d, snapshot)).toEqual({
    kind: 'station',
    nodeId: 'b',
    lon: primary.lon!,
    lat: primary.lat!,
  })
})

test('failed terrain stops do not claim a subject or immediately retry the same node', () => {
  const d = new CameraDirector()
  const snapshot = data([node('a', 'repeater'), node('b', 'repeater')])
  expect(next(d, snapshot)).toMatchObject({nodeId: 'a'})
  d.complete(false)
  expect(d.state).toBe('rest')
  expect(d.subject).toBeUndefined()
  expect(next(d, snapshot)).toMatchObject({nodeId: 'b'})
  d.reset()
  expect(d.advance(60000, snapshot, undefined, false, TEST_NOW)).toBeUndefined()
  expect(d.state).toBe('overview')
})

test('empty or invalid networks rest instead of producing fictional destinations', () => {
  const d = new CameraDirector()
  expect(next(d, data([{...node('a', 'room'), lat: null}]))).toBeUndefined()
  expect(d.state).toBe('rest')
})

test('a packet shot is opportunistic, bounded to once per tour cycle, and returns to rest', () => {
  const d = new CameraDirector()
  const snapshot = data([node('a', 'repeater')])
  const subject = {ref: '1234567890abcdef@1', legId: 'hop'}
  let stop: TourStop | undefined
  for (let i = 0; i < 1500 && !stop; i++) stop = d.advance(100, snapshot, subject, false, TEST_NOW)
  expect(stop).toEqual({kind: 'packet', subject})
  expect(d.state).toBe('packet-follow')
  expect(d.advance(100, snapshot, subject, false, TEST_NOW)).toBeUndefined()
  d.complete(true)
  expect(d.state).toBe('rest')
  stop = undefined
  for (let i = 0; i < 1500 && !stop; i++) stop = d.advance(100, snapshot, subject, false, TEST_NOW)
  expect(stop).toMatchObject({kind: 'station', nodeId: 'a'})
})

test('a compact neighborhood is shown once between individual station stops', () => {
  const d = new CameraDirector()
  const snapshot = data([
    node('a', 'repeater'),
    {...node('b', 'room'), lon: 14.21},
    {...node('c', 'observer'), lat: 57.705},
  ])
  expect(next(d, snapshot)).toMatchObject({kind: 'station', nodeId: 'a'})
  d.complete(true)
  expect(next(d, snapshot)).toMatchObject({kind: 'station', nodeId: 'b'})
  d.complete(true)
  expect(next(d, snapshot)).toMatchObject({kind: 'neighborhood'})
  d.complete(true)
  expect(d.state).toBe('neighborhood')
  expect(d.subject).toBeUndefined()
  expect(next(d, snapshot)).toMatchObject({kind: 'station', nodeId: 'c'})
  d.complete(true)
  expect(next(d, snapshot)).toEqual({kind: 'overview'})
})

test('historical highlights are a separate optional tour stop with a cooldown', () => {
  const d = new CameraDirector()
  const now = 100000000
  const highlight = {
    kind: 'distance' as const,
    packetRef: '1234567890abcdef@1',
    heardAt: now - 60000,
    payloadType: 4,
    distanceKm: 1,
    observerCount: 2,
    observerIds: ['a', 'b'],
    route: [{from: 'a', to: 'b'}],
    sampled: false,
  }
  const snapshot = {...data([node('a', 'repeater'), node('b', 'room')]), highlights: [highlight]}
  function choose() {
    for (let i = 0; i < 1500; i++) {
      const stop = d.advance(100, snapshot, undefined, true, now)
      if (stop) return stop
    }
  }
  expect(choose()?.kind).toBe('station')
  d.complete(true)
  expect(choose()?.kind).toBe('station')
  d.complete(true)
  expect(choose()).toEqual({kind: 'replay', highlight})
  d.replayStarted()
  expect(d.state).toBe('replay')
  d.complete(true)
  expect(d.state).toBe('rest')
  expect(choose()?.kind).toBe('station')
  d.complete(true)
  expect(choose()?.kind).toBe('overview')
  d.complete(true)
  expect(choose()?.kind).toBe('station')
  d.complete(true)
  expect(choose()?.kind).toBe('station')
  d.complete(true)
  expect(choose()?.kind).toBe('station')
})

test('a repeater shows real radio neighbors inside its own visit, without extra visits', () => {
  const director = new CameraDirector()
  const snapshot = {
    ...data([
      node('a', 'repeater'),
      {...node('b', 'repeater'), lon: 14.3},
      {...node('c', 'repeater'), lon: 14.4},
      {...node('d', 'room'), lon: 14.5},
    ]),
    qualityLinks: [
      {
        id: 'ab',
        from: 'a',
        to: 'b',
        time: 1000,
        confidence: 'inferred' as const,
        quality: {
          source: 'neighbor' as const,
          direction: 'unknown' as const,
          snr: 8,
          rssi: null,
          samples: 0,
          lastSeen: 1000,
        },
      },
      {id: 'outside', from: 'a', to: 'missing', time: 1000, confidence: 'direct-advert' as const},
    ],
  }
  expect(next(director, snapshot)).toMatchObject({kind: 'station', nodeId: 'a'})
  director.complete(true)
  expect(next(director, snapshot)).toMatchObject({kind: 'neighbor', nodeId: 'a', neighborId: 'b'})
  director.complete(true)
  expect(director.subject).toBe('a')
  expect(director.neighborSubject).toBe('b')
  expect(next(director, snapshot)).toMatchObject({kind: 'station', nodeId: 'd'})
  expect(director.neighborSubject).toBeUndefined()
})

test('active city holds while radio traffic continues, leaves after 30 seconds of silence', () => {
  const now = TEST_NOW
  const snapshot = {
    ...data([
      node('a', 'repeater'),
      {...node('b', 'room'), lon: 14.22},
      {...node('c', 'observer'), lat: 57.72},
    ]),
    links: [
      {id: 'ab', from: 'a', to: 'b', time: now, confidence: 'inferred' as const},
      {id: 'bc', from: 'b', to: 'c', time: now, confidence: 'inferred' as const},
    ],
  }
  for (const continuing of [false, true]) {
    const director = new CameraDirector()
    expect(next(director, snapshot)?.kind).toBe('station')
    director.complete(true)
    expect(next(director, snapshot)?.kind).toBe('station')
    director.complete(true)
    expect(next(director, snapshot)).toMatchObject({kind: 'neighborhood', activePairs: 2})
    director.complete(true)
    let stop: TourStop | undefined
    const frames = continuing ? 3000 : 300
    for (let i = 0; i < frames - 1; i++) {
      const at = now + i * 100
      const links =
        continuing && i % 100 === 0
          ? snapshot.links.map((link) => ({...link, time: at}))
          : snapshot.links
      stop = director.advance(100, {...snapshot, links}, undefined, false, at)
      expect(stop).toBeUndefined()
      if (continuing && i % 100 === 0) snapshot.links = links
    }
    const at = now + frames * 100
    stop = director.advance(100, snapshot, undefined, false, at)
    if (!continuing && !stop) stop = director.advance(100, snapshot, undefined, false, at + 100)
    expect(stop?.kind).toBe('station')
  }
})

test('heavy scoped traffic defers an incoming station flight and resumes it after quiet', () => {
  const now = 100000000
  const director = new CameraDirector()
  const snapshot = data([
    node('a', 'repeater'),
    {...node('b', 'room'), lon: 14.22},
    {...node('c', 'observer'), lat: 57.72},
  ])
  const trafficEvents = Array.from({length: 6}, (_, i) => ({
    id: 'hop-' + i,
    packetRef: 'packet-' + i,
    from: i % 2 ? 'b' : 'a',
    to: i % 2 ? 'c' : 'b',
    heardAt: now,
    payloadType: 4,
    confidence: 'inferred' as const,
  }))
  const busy = {...snapshot, trafficEvents}
  let station: TourStop | undefined
  for (let i = 0; i < 300 && !station; i++)
    station = director.advance(100, snapshot, undefined, true, now)
  expect(station).toMatchObject({kind: 'station', nodeId: 'a'})
  director.observeTraffic(busy, now)
  expect(director.busy).toBe(true)
  expect(director.deferForTraffic()).toBe(true)
  expect(director.canChoosePacket).toBe(false)
  const city = director.advance(100, busy, {ref: 'p', legId: 'hop'}, true, now)
  expect(city).toMatchObject({kind: 'neighborhood', activePairs: 2})
  director.complete(true)
  expect(director.state).toBe('neighborhood')
  // A quiet city exits after 30 seconds; global activity is also below the
  // low threshold for 30 seconds. No station is scheduled before then.
  director.observeTraffic(snapshot, now + 16000)
  director.observeTraffic(snapshot, now + 46000)
  expect(director.busy).toBe(false)
  let resumed: TourStop | undefined
  for (let i = 0; i < 400 && !resumed; i++)
    resumed = director.advance(100, snapshot, undefined, true, now + 46000 + i * 100)
  expect(resumed).toMatchObject({kind: 'station', nodeId: 'a'})
})

test('busy diffuse traffic stays in overview even when a replay or packet is offered', () => {
  const now = 100000000
  const director = new CameraDirector()
  const snapshot = data([node('a', 'repeater'), {...node('b', 'room'), lon: 15}])
  const busy = {
    ...snapshot,
    trafficEvents: Array.from({length: 12}, (_, i) => ({
      id: 'hop-' + i,
      packetRef: 'packet-' + i,
      from: 'a',
      to: 'b',
      heardAt: now,
      payloadType: 4,
      confidence: 'inferred' as const,
    })),
  }
  let overviews = 0
  for (let i = 0; i < 1000; i++) {
    const at = now + i * 100
    const live = {...busy, trafficEvents: busy.trafficEvents.map((e) => ({...e, heardAt: at}))}
    const stop = director.advance(100, live, {ref: 'p', legId: 'hop'}, true, at)
    expect(director.busy).toBe(true)
    if (stop) {
      expect(stop.kind).toBe('overview')
      overviews++
      director.complete(true)
    }
  }
  expect(overviews).toBe(1)
  expect(director.state).toBe('overview')
})

test('automatic station visits exclude nodes unheard for 24 hours or more', () => {
  const director = new CameraDirector()
  const snapshot = data([
    {...node('a', 'repeater'), lastSeen: TEST_NOW - 86400000},
    {...node('b', 'repeater'), lastSeen: 0},
    {...node('c', 'repeater'), lastSeen: TEST_NOW + 1000},
    {...node('d', 'repeater'), lastSeen: TEST_NOW - 86399999},
  ])
  expect(next(director, snapshot)).toMatchObject({kind: 'station', nodeId: 'd'})
  expect(next(new CameraDirector(), data(snapshot.nodes.slice(0, 3)))).toBeUndefined()
})

test('stale radio neighbors are skipped even when old link evidence remains', () => {
  const director = new CameraDirector()
  const snapshot = {
    ...data([
      node('a', 'repeater'),
      {...node('b', 'repeater'), lon: 14.3, lastSeen: TEST_NOW - 86400000},
      {...node('c', 'room'), lat: 57.8},
    ]),
    links: [{id: 'ab', from: 'a', to: 'b', time: TEST_NOW, confidence: 'direct-advert' as const}],
  }
  expect(next(director, snapshot)).toMatchObject({kind: 'station', nodeId: 'a'})
  director.complete(true)
  expect(next(director, snapshot)).toMatchObject({kind: 'station', nodeId: 'c'})
})
