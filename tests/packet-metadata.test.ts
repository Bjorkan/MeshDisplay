import {expect, test} from 'bun:test'
import {PacketMetadataCache} from '../backend/beacon/packetMetadata'
import {beaconPacketObservationSchema} from '../backend/beacon/types'
import {packetReference, packetLabel, combinePacketMetadata} from '../src/shared/packetMetadata'
import type {TrafficEvent, Snapshot} from '../src/shared/types'
import {TrafficTimeline} from '../src/engine/map/trafficTimeline'

const a = 'a'.repeat(64),
  b = 'b'.repeat(64),
  c = 'c'.repeat(64)
const hash = '1234567890abcdef'
const time = 90000
const ref = packetReference(hash, time)!
const source = {confidence: 'high', nodes: [{id: 'uuid', publicKey: a, name: 'Anna'}]}
const destination = {confidence: 'high', nodes: [{id: 'uuid2', publicKey: b, name: 'Jesper'}]}
const observation = (resolvedDestination: unknown = destination) =>
  beaconPacketObservationSchema.parse({
    packetHash: hash,
    packet: {originPubkey: a, payloadType: 2, routeType: 2},
    observation: {
      observerId: 'observer',
      heardAt: time,
      resolvedSource: source,
      resolvedDestination,
    },
  })
const leg: TrafficEvent = {
  id: 'hop',
  packetRef: ref,
  from: c,
  to: a,
  heardAt: time,
  payloadType: 2,
  confidence: 'inferred',
}

test('identity metadata uses end-to-end evidence, not the radio hop', () => {
  const cache = new PacketMetadataCache()
  cache.observe(
    observation(),
    () => undefined,
    () => null,
    time,
  )
  expect(packetLabel({...leg, metadata: cache.get(ref, time)}, () => undefined)).toBe(
    'Anna → Jesper',
  )
  expect(cache.get(packetReference(hash, time + 30000), time)).toBeUndefined()
  expect(cache.get(ref, time + 91000)).toBeUndefined()
})

test('conflicting or ambiguous recipients are not shown', () => {
  const cache = new PacketMetadataCache()
  cache.observe(
    observation(),
    () => undefined,
    () => null,
    time,
  )
  cache.observe(
    observation({confidence: 'ambiguous', nodes: destination.nodes}),
    () => undefined,
    () => null,
    time + 1,
  )
  expect(packetLabel({...leg, metadata: cache.get(ref, time + 1)}, () => undefined)).toBe(
    'From Anna',
  )
  const merged = combinePacketMetadata(
    {updatedAt: 1, recipient: {id: a, evidence: 'resolved'}},
    {updatedAt: 2, recipient: {id: b, evidence: 'resolved'}},
  )
  expect(merged.recipient).toBeNull()
})

test('late metadata changes the active label without replay or restarting the hop', () => {
  const timeline = new TrafficTimeline<string>()
  const batch = (event: TrafficEvent) =>
    ({trafficEvents: [event], generatedAt: time, links: []}) as unknown as Snapshot
  timeline.ingest(batch(leg), 0, true)
  timeline.sample(0, () => 'path')
  timeline.ingest(
    batch({
      ...leg,
      metadata: {updatedAt: time, recipient: {id: b, name: 'Jesper', evidence: 'resolved'}},
    }),
    1000,
    true,
  )
  const active = timeline.sample(1100, () => 'path')
  expect(active).toHaveLength(1)
  expect(active[0].t).toBeCloseTo(0.5)
  expect(packetLabel(active[0].event, () => undefined)).toBe('To Jesper')
  expect(timeline.sample(2200, () => 'path')).toHaveLength(0)
})

test('Public previews require exact approved channel ID and a unique fresh observed group-text packet', () => {
  const cache = new PacketMetadataCache()
  const packet = observation()
  packet.packet.payloadType = 5
  cache.observe(
    packet,
    () => undefined,
    () => null,
    time,
  )
  const channel = {id: 16, name: 'Public', channelHash: '11', keyKnown: true, isHashtag: false}
  const message = {
    packetHash: hash,
    channelHash: '11',
    senderName: 'Reported name',
    content: 'Hello',
    sentAt: time,
  }
  expect(cache.publicMessages(channel, 0, [message], time)).toBe(false)
  expect(cache.publicMessages({...channel, id: 17}, 16, [message], time)).toBe(false)
  expect(cache.publicMessages({...channel, name: 'Private'}, 16, [message], time)).toBe(false)
  expect(cache.publicMessages(channel, 16, [{...message, channelHash: '25'}], time)).toBe(false)
  expect(cache.publicMessages(channel, 16, [message], time + 60000)).toBe(false)
  expect(cache.publicMessages(channel, 16, [message], time + 30000)).toBe(true)
  expect(cache.get(ref, time + 30000)?.publicMessage?.preview).toBe('Hello')
  expect(
    packetLabel({...leg, payloadType: 5, metadata: cache.get(ref, time)}, () => undefined),
  ).toBe('#Public · Reported name')
})
