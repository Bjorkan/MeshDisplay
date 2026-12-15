import {expect, test} from 'bun:test'
import type {Snapshot, TrafficEvent} from '../src/shared/types'
import {PACKET_DURATION_MS, TrafficTimeline} from '../src/engine/map/trafficTimeline'

function event(id: string, heardAt = 10000): TrafficEvent {
  return {id, from: 'a', to: 'b', heardAt, payloadType: 4, confidence: 'inferred'}
}

function batch(events: TrafficEvent[], generatedAt = 14000): Snapshot {
  return {trafficEvents: events, generatedAt, links: []} as unknown as Snapshot
}

test('delayed packets start at zero and multiple packets share a path independently', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest(batch([event('a'), event('b')]), 100, true)
  expect(timeline.sample(100, () => 'path').map((p) => p.t)).toEqual([0])
  expect(timeline.sample(280, () => 'path')[1].t).toBe(0)
  expect(timeline.sample(100 + PACKET_DURATION_MS / 2, () => 'path')[0].t).toBe(0.5)
  timeline.ingest(batch([event('a'), event('b'), event('c')]), 2000, true)
  expect(timeline.sample(2000, () => 'path').map((p) => p.event.id)).toEqual(['a', 'b', 'c'])
  expect(timeline.sample(100 + PACKET_DURATION_MS, () => 'path').map((p) => p.event.id)).toEqual([
    'b',
    'c',
  ])
})

test('overlapping batches never replay completed packets', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest(batch([event('a')]), 0, true)
  timeline.sample(0, () => 'path')
  expect(timeline.sample(4000, () => 'path')).toEqual([])
  timeline.ingest(batch([event('a')], 15000), 4100, true)
  expect(timeline.sample(4100, () => 'path')).toEqual([])
})

test('a packet waits for missing terrain anchors and begins when they exist', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest(batch([event('a')]), 100, true)
  expect(timeline.sample(3000, () => undefined)).toEqual([])
  expect(timeline.sample(4000, () => 'path')[0].t).toBe(0)
})

test('off mode discards traffic without replaying it on re-enable', () => {
  const timeline = new TrafficTimeline<string>()
  const snapshot = batch([event('a')])
  timeline.ingest(snapshot, 0, false)
  timeline.ingest(snapshot, 100, true)
  expect(timeline.sample(100, () => 'path')).toEqual([])
  timeline.ingest(batch([event('a'), event('b')]), 200, true)
  expect(timeline.sample(200, () => 'path').map((p) => p.event.id)).toEqual(['b'])
})

test('old events and unresolved anchors expire', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest(batch([event('old', 0), event('fresh', 19000)], 20000), 0, true)
  expect(timeline.sample(0, () => undefined)).toEqual([])
  expect(timeline.sample(6000, () => undefined)).toEqual([])
  expect(timeline.hasWork).toBe(false)
})

test('independent directed links can start in the same frame', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest(batch([event('a'), {...event('b'), from: 'c'}]), 100, true)
  expect(timeline.sample(100, () => 'path').map((p) => p.t)).toEqual([0, 0])
})

test('successive Beacon legs wait at the receiving node until the previous hop arrives', () => {
  const timeline = new TrafficTimeline<string>()
  const first = event('first')
  const second = {...event('second'), from: 'b', to: 'c', previousId: first.id}
  const third = {...event('third'), from: 'c', to: 'd', previousId: second.id}
  timeline.ingest(batch([first, second, third]), 0, true)
  expect(timeline.sample(0, () => 'path').map((p) => p.event.id)).toEqual(['first'])
  expect(timeline.linkProgress('b>c')).toBe(0)
  expect(timeline.sample(PACKET_DURATION_MS, () => 'path')).toMatchObject([{event: second, t: 0}])
  expect(timeline.sample(2 * PACKET_DURATION_MS, () => 'path')).toMatchObject([
    {event: third, t: 0},
  ])
  expect(timeline.sample(3 * PACKET_DURATION_MS, () => 'path')).toEqual([])
})

test('direct event time does not change the snapshot generation clock', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest({...batch([event('a', 15000)], 14000), trafficGeneratedAt: 15100}, 0, true)
  expect(timeline.sample(0, () => 'path')).toHaveLength(1)
})

test('active packet paths follow moved station anchors without restarting time', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest(batch([event('a')]), 0, true)
  expect(timeline.sample(0, () => 'old')[0].path).toBe('old')
  expect(timeline.sample(1100, () => 'new', true)[0]).toMatchObject({path: 'new', t: 0.5})
})

test('only actual animated legs emit one departure and arrival; successors start after arrival', () => {
  const timeline = new TrafficTimeline<string>()
  const first = event('first')
  const second = {...event('second'), from: 'b', to: 'c', previousId: first.id}
  const phases: string[] = []
  const reaction = (e: TrafficEvent, phase: 'departure' | 'arrival') =>
    phases.push(e.id + ':' + phase)
  timeline.ingest(batch([first, second]), 0, true)
  timeline.sample(0, () => undefined, false, reaction)
  expect(phases).toEqual([])
  timeline.sample(100, () => 'path', false, reaction)
  timeline.sample(200, () => 'path', false, reaction)
  timeline.ingest(batch([first, second]), 300, true)
  timeline.sample(2300, () => 'path', false, reaction)
  expect(phases).toEqual(['first:departure', 'first:arrival', 'second:departure'])
  timeline.sample(9000, () => 'path', false, reaction)
  expect(phases).toHaveLength(3)
})

test('fallback legacy links cannot produce node reactions', () => {
  const timeline = new TrafficTimeline<string>()
  timeline.ingest(
    {generatedAt: 14000, links: [{...event('legacy'), time: 10000}]} as unknown as Snapshot,
    0,
    true,
  )
  const phases: string[] = []
  timeline.sample(
    0,
    () => 'path',
    false,
    (_, phase) => phases.push(phase),
  )
  timeline.sample(
    PACKET_DURATION_MS,
    () => 'path',
    false,
    (_, phase) => phases.push(phase),
  )
  expect(phases).toEqual([])
})
