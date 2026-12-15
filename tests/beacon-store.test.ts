/**
 * Deterministic offline replay through the Beacon-backed pipeline:
 * synthetic Beacon payloads -> adapter -> ingest (SQLite) -> snapshot.
 *
 * Fully offline: isolated temp DATA_DIR, synthetic keys only, real
 * Date.now() windows with relative assertions. No network, no personal
 * data: every public key is an invented fixed pattern, every name and
 * coordinate invented for tests.
 */
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, test} from 'bun:test'
import {parseSnapshot, SNAPSHOT_VERSION} from '../src/shared/api'
import {offsetKm, withinRadius, wrapLongitudeDelta} from '../src/shared/geo'
import {
  beaconPacketObservationSchema,
  type BeaconNode,
  type BeaconObserver,
  type BeaconPacketSummary,
} from '../backend/beacon/types'

// Isolated database for this file. backend/* reads env at import time, so
// the storage and sync modules are imported dynamically after the env is set
// (static imports would initialise config with the ambient environment).
const obsA = 'aa'.repeat(32)
const obsB = 'bb'.repeat(32)
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'meshdisplay-beacon-'))
process.env.OBSERVER_POSITIONS = JSON.stringify({
  [obsA]: {lat: 57.79, lon: 14.17},
  [obsB]: {lat: 57.77, lon: 14.15},
})
process.env.BEACON_URL = ''
const {
  upsertNodes,
  upsertObservers,
  upsertPackets,
  insertObservations,
  liveTrafficEvents,
  replaceNeighbors,
  resolveObserverUuid,
  setObserverNode,
  nodeRow,
  observerRow,
  packetRow,
  routeLetter,
  snapshot,
} = await import('../backend/database')
const {
  adaptDetailObservation,
  adaptWsObservation,
  isUsableObservation,
  lastHopFromPath,
  singleHighSource,
} = await import('../backend/beacon/sync')

const NOW = Date.now()
const R1 = '11'.repeat(32)
const R2 = '22'.repeat(32)

function beaconNode(o: Partial<BeaconNode> & {publicKey: string}): BeaconNode {
  return {
    id: '00000000-0000-4000-8000-' + o.publicKey.slice(0, 12),
    name: 'Fixture',
    nodeType: 2,
    nodeTypeName: 'repeater',
    lat: 57.7826,
    lng: 14.1618,
    lastSeen: NOW,
    lastAdvertAt: NOW,
    firstSeen: NOW - 86400000,
    iatas: [],
    isObserver: false,
    knownNeighborCount: 0,
    stale: false,
    ...o,
  }
}

function beaconObserver(o: Partial<BeaconObserver> & {publicKey: string}): BeaconObserver {
  return {
    id: '10000000-0000-4000-8000-' + o.publicKey.slice(0, 12),
    displayName: 'FixtureObserver',
    status: 'online',
    lastSeen: NOW,
    ...o,
  }
}

function packetSummary(
  o: Partial<BeaconPacketSummary> & {packetHash: string},
): BeaconPacketSummary {
  return {
    payloadType: 4,
    payloadTypeName: 'advert',
    routeType: 1,
    routeTypeName: 'FLOOD',
    firstHeardAt: NOW,
    lastHeardAt: NOW,
    observationCount: 1,
    ...o,
  }
}

test('beacon node mapping keeps identity, kind and honest positions', () => {
  upsertNodes([
    nodeRow(
      beaconNode({publicKey: R1, name: 'FixtureRepeater', nodeType: 2, nodeTypeName: 'repeater'}),
    ),
    nodeRow(
      beaconNode({publicKey: R2, name: 'FixtureRoom', nodeType: 3, nodeTypeName: 'room_server'}),
    ),
    nodeRow(beaconNode({publicKey: '33'.repeat(32), name: 'Nowhere', lat: 0, lng: 0})),
    nodeRow(
      beaconNode({publicKey: '44'.repeat(32), name: '', nodeType: 99, nodeTypeName: 'mystery'}),
    ),
  ])
  const s = snapshot('connected')
  expect(s.version).toBe(SNAPSHOT_VERSION)
  expect(s.nodes.find((n) => n.id === R1)).toMatchObject({
    kind: 'repeater',
    lat: 57.7826,
    lon: 14.1618,
  })
  expect(s.nodes.find((n) => n.id === R2)?.kind).toBe('room')
  // Zero coordinates mean unknown position, never a mapped station.
  expect(s.nodes.some((n) => n.id === '33'.repeat(32))).toBe(false)
  // Unknown kinds keep identity with a fallback kind and name.
  const mystery = s.nodes.find((n) => n.id === '44'.repeat(32))
  expect(mystery).toMatchObject({kind: 'unknown', name: '44444444'})
  expect(parseSnapshot(JSON.parse(JSON.stringify(s)))).toBeTruthy()
})

test('observer uuid map resolves for event attribution', () => {
  upsertObservers([
    observerRow(beaconObserver({publicKey: obsA, displayName: 'ObsA', iata: 'JKG'})),
    observerRow(
      beaconObserver({publicKey: obsB, displayName: 'ObsB', iata: 'JKG', status: 'offline'}),
    ),
  ])
  expect(resolveObserverUuid('10000000-0000-4000-8000-' + obsA.slice(0, 12))).toMatchObject({
    id: obsA,
  })
  expect(resolveObserverUuid('no-such-uuid')).toBeNull()
  const byId = new Map(snapshot('connected').observers.map((o) => [o.id, o.presence]))
  expect(byId.get(obsA)).toBe('live')
  expect(byId.get(obsB)).toBe('offline')
  expect(parseSnapshot(JSON.parse(JSON.stringify(snapshot('connected')))).observers).toHaveLength(2)
})

test('observations deduplicate exactly, repeats an hour later are distinct', () => {
  const base = {
    packetHash: 'abcdef0123456789',
    time: NOW,
    observerId: obsA,
    kind: 4,
    route: 'F',
    hops: 0,
    hashSize: 2,
    rssi: -90,
    snr: 7.5,
    senderId: R1,
    lastHop: null,
    resolvedSource: null,
    resolvedConfidence: null,
  }
  expect(insertObservations([{...base, serverId: 1001}])).toBe(1)
  // Exact redelivery (same triple, with or without server id) collapses.
  expect(insertObservations([{...base, serverId: 1001}])).toBe(0)
  expect(insertObservations([{...base, serverId: null}])).toBe(0)
  // Out-of-order arrival of the same event still collapses, not doubles.
  expect(insertObservations([{...base, serverId: null}])).toBe(0)
  // A verbatim repeat an hour later is a genuinely new radio event (stored,
  // though aged out of the 60 s recent window).
  expect(insertObservations([{...base, serverId: 1002, time: NOW - 3600000}])).toBe(1)
  // A different observer hearing the same packet is a separate observation.
  expect(insertObservations([{...base, serverId: 1003, observerId: obsB, time: NOW}])).toBe(1)
  const recent = snapshot('connected').recent.filter((r) => r.packetHash === 'abcdef0123456789')
  expect(recent).toHaveLength(2)
})

test('arches are confirmed jumps: direct or uniquely-resolved path legs', () => {
  const t = Date.now()
  const U2 = '00000000-0000-4000-8000-222222222222'
  const U44 = '00000000-0000-4000-8000-444444444444'
  const path = (hops: [string, string | null][]) => JSON.stringify(hops.map(([c, u]) => [c, u]))
  insertObservations([
    {
      serverId: 2001,
      packetHash: 'directadvert0001',
      time: t,
      observerId: obsA,
      kind: 4,
      route: 'F',
      hops: 0,
      hashSize: 2,
      rssi: -80,
      snr: 8,
      senderId: R1,
      lastHop: null,
      resolvedSource: null,
      resolvedConfidence: null,
    },
    {
      serverId: 2002,
      packetHash: 'relayedlegs00002',
      time: t,
      observerId: obsA,
      kind: 2,
      route: 'F',
      hops: 2,
      hashSize: 3,
      rssi: -95,
      snr: 3,
      // Decoy sender: relayed arches come only from confirmed path legs.
      senderId: R1,
      lastHop: 'aabbcc',
      resolvedSource: '{"confidence":"high"}',
      resolvedConfidence: 'high',
      resolvedPath: path([
        ['high', U2],
        ['high', U44],
      ]),
    },
    {
      serverId: 2003,
      packetHash: 'ambiguous0000003',
      time: t,
      observerId: obsA,
      kind: 2,
      route: 'F',
      hops: 3,
      hashSize: 2,
      rssi: -95,
      snr: 3,
      senderId: null,
      lastHop: 'ff',
      resolvedSource: null,
      resolvedConfidence: null,
    },
    {
      serverId: 2004,
      packetHash: 'onebyte000000004',
      time: t,
      observerId: obsA,
      kind: 2,
      route: 'F',
      hops: 3,
      hashSize: 1,
      rssi: -95,
      snr: 3,
      senderId: R2,
      lastHop: 'ff',
      resolvedSource: null,
      resolvedConfidence: null,
    },
    {
      serverId: 2005,
      packetHash: 'fourbyte00000005',
      time: t,
      observerId: obsA,
      kind: 2,
      route: 'F',
      hops: 3,
      hashSize: 4,
      rssi: -95,
      snr: 3,
      senderId: R2,
      lastHop: 'aabbccdd',
      resolvedSource: null,
      resolvedConfidence: null,
    },
    {
      serverId: 2006,
      packetHash: 'agedout0000000006',
      time: t - 360000,
      observerId: obsA,
      kind: 4,
      route: 'F',
      hops: 0,
      hashSize: 2,
      rssi: -80,
      snr: 8,
      senderId: R1,
      lastHop: null,
      resolvedSource: null,
      resolvedConfidence: null,
    },
    {
      serverId: 2007,
      packetHash: 'mixedconflict0007',
      time: t,
      observerId: obsA,
      kind: 2,
      route: 'F',
      hops: 1,
      hashSize: 3,
      rssi: -90,
      snr: 5,
      senderId: R2,
      lastHop: 'aabbcc',
      resolvedSource: '{"confidence":"high"}',
      resolvedConfidence: 'high',
      resolvedPath: path([['high', U2]]),
    },
    {
      serverId: 2008,
      packetHash: 'mixedconflict0007',
      time: t,
      observerId: obsB,
      kind: 2,
      route: 'F',
      hops: 1,
      hashSize: 2,
      rssi: -91,
      snr: 4,
      senderId: null,
      lastHop: 'aabb',
      resolvedSource: '{"confidence":"ambiguous"}',
      resolvedConfidence: 'ambiguous',
    },
    {
      serverId: 2009,
      packetHash: 'presaved00000009',
      time: t - 120000,
      observerId: obsB,
      kind: 2,
      route: 'F',
      hops: 1,
      hashSize: 3,
      rssi: -90,
      snr: 5,
      senderId: '44'.repeat(32),
      lastHop: 'aabbcc',
      resolvedSource: '{"confidence":"high"}',
      resolvedConfidence: 'high',
      resolvedPath: path([['high', U44]]),
    },
    {
      serverId: 2010,
      packetHash: 'presaved00000009',
      time: t,
      observerId: obsB,
      kind: 2,
      route: 'F',
      hops: 2,
      hashSize: 2,
      rssi: -91,
      snr: 4,
      senderId: null,
      lastHop: 'aabb',
      resolvedSource: '{"confidence":"ambiguous"}',
      resolvedConfidence: 'ambiguous',
    },
    {
      serverId: 2011,
      packetHash: 'directonebyte11',
      time: t,
      observerId: obsA,
      kind: 4,
      route: 'F',
      hops: 0,
      hashSize: 1,
      rssi: -80,
      snr: 8,
      senderId: R1,
      lastHop: null,
      resolvedSource: null,
      resolvedConfidence: null,
    },
  ])
  const links = snapshot('connected').links
  // One arch per pair, latest observation wins. The direct jump and the two
  // confirmed relay legs draw; the decoy sender draws nothing.
  expect(links.filter((l) => l.from === R1 && l.to === obsA)).toHaveLength(1)
  expect(links.find((l) => l.from === R1 && l.to === obsA)).toMatchObject({
    confidence: 'direct-advert',
    payloadType: 4,
  })
  expect(links.filter((l) => l.from === R2 && l.to === '44'.repeat(32))).toHaveLength(1)
  expect(links.filter((l) => l.from === '44'.repeat(32) && l.to === obsA)).toHaveLength(1)
  expect(links.filter((l) => ['direct-advert', 'inferred'].includes(l.confidence))).toHaveLength(
    links.length,
  )
  // The actual receiver's signal belongs to the final leg only.
  expect(links.find((l) => l.from === R2 && l.to === '44'.repeat(32))?.quality?.snr).toBeNull()
  expect(links.find((l) => l.from === '44'.repeat(32) && l.to === obsA)?.quality?.snr).toBe(3)
  // No sender-based relay arch: the decoy sender draws nothing.
  expect(links.some((l) => l.from === R2 && l.to === obsA)).toBe(false)
  // The mixed packet drew nothing anywhere, despite its clean leg.
  expect(links.some((l) => l.from === R2 && l.to === obsB)).toBe(false)
  // Jumps before the ambiguous one are saved; the pre-ambiguity arch stands.
  const presaved = links.filter((l) => l.from === '44'.repeat(32) && l.to === obsB)
  expect(presaved).toHaveLength(1)
  expect(presaved[0]?.time).toBe(t - 120000)
  // No arch is older than the fade window.
  expect(links.every((l) => Date.now() - l.time < 300000)).toBe(true)
})

test('REST enrichment preserves one observation and adds attribution', () => {
  const row = {
    serverId: null,
    packetHash: '1234567890abcdef',
    time: Date.now(),
    observerId: obsA,
    kind: 4,
    route: 'F',
    hops: 0,
    hashSize: 2,
    rssi: -90,
    snr: null,
    senderId: null,
    lastHop: null,
    resolvedSource: null,
    resolvedConfidence: null,
  }
  expect(insertObservations([row])).toBe(1)
  expect(insertObservations([{...row, serverId: 9999, senderId: R1, snr: 8}])).toBe(0)
  expect(insertObservations([row])).toBe(0)
  const recent = snapshot('connected').recent.filter((r) => r.packetHash === row.packetHash)
  expect(recent).toHaveLength(1)
  expect(recent[0]).toMatchObject({senderId: R1, snr: 8})
})

test('neighbor pairs never invent live traffic; quality mode can show measured neighbors', () => {
  replaceNeighbors(obsA, [{id: R1, time: Date.now(), snr: 7}])
  replaceNeighbors(obsB, [
    {id: 'ff'.repeat(32), time: Date.now(), snr: 5},
    {id: R2, time: Date.now(), snr: 0},
  ])
  const {links, qualityLinks} = snapshot('connected')
  expect(links.every((l) => l.confidence === 'direct-advert' || l.confidence === 'inferred')).toBe(
    true,
  )
  // The R1->obsA arch comes from packet observations, grouped to one arch.
  expect(links.filter((l) => l.from === R1 && l.to === obsA)).toHaveLength(1)
  const neighbor = qualityLinks?.find(
    (l) => [l.from, l.to].includes(R2) && [l.from, l.to].includes(obsB),
  )
  expect(neighbor?.quality).toMatchObject({source: 'neighbor', samples: 0, snr: 0})
  expect(neighbor?.trafficAt).toBeNull()
  expect(neighbor?.persistent).toBe(true)
})

test('associated observer radios anchor observers at node positions', () => {
  const stranger = 'dd'.repeat(32)
  const strangerUuid = '20000000-0000-4000-8000-0000000000dd'
  upsertObservers([
    {
      uuid: strangerUuid,
      publicKey: stranger,
      name: 'Stranger',
      region: 'JKG',
      lastSeen: Date.now(),
      status: 'online',
      firmware: null,
    },
  ])
  // No association and no configured position: not site-local, no links.
  expect(snapshot('connected').nodes.some((n) => n.id === stranger)).toBe(false)
  setObserverNode(strangerUuid, R1, Date.now())
  const s = snapshot('connected')
  const anchored = s.nodes.find((n) => n.id === stranger)
  expect(anchored).toMatchObject({kind: 'observer', lat: 57.7826, lon: 14.1618})
  // Links now resolve through the anchored observer.
  insertObservations([
    {
      serverId: 9001,
      packetHash: 'cc'.repeat(8),
      time: Date.now(),
      observerId: stranger,
      kind: 4,
      route: 'D',
      hops: 0,
      hashSize: 2,
      rssi: -70,
      snr: 10,
      senderId: R2,
      lastHop: null,
      resolvedSource: null,
      resolvedConfidence: null,
    },
  ])
  const link = snapshot('connected').links.find((l) => l.from === R2 && l.to === stranger)
  expect(link).toMatchObject({from: R2, to: stranger, confidence: 'direct-advert'})
})

test('logical packets come straight from packet rows', () => {
  upsertPackets([
    packetRow(
      packetSummary({packetHash: 'feedbeef12345678', payloadType: 5, observationCount: 2}),
      [obsA, obsB],
    ),
  ])
  const packets = snapshot('connected').packets
  const p = packets.find((x) => x.hash === 'feedbeef12345678')
  expect(p).toMatchObject({observers: [obsA, obsB], receptions: 2, kinds: [5]})
  expect(p!.id).toBe('pkt:feedbeef12345678')
})

test('wire contract is version 2 and rejects version 1', () => {
  const s = snapshot('connected')
  expect(s.version).toBe(2)
  expect(() => parseSnapshot({...s, version: 1})).toThrow()
  expect(() => parseSnapshot({})).toThrow()
})

test('only direct and 2-3 byte receptions are stored; 1-byte relayed is dropped', () => {
  expect(isUsableObservation(0, 0)).toBe(true)
  expect(isUsableObservation(0, 1)).toBe(true)
  expect(isUsableObservation(0, 4)).toBe(true)
  expect(isUsableObservation(3, 1)).toBe(false)
  expect(isUsableObservation(3, 2)).toBe(true)
  expect(isUsableObservation(2, 3)).toBe(true)
  expect(isUsableObservation(1, 4)).toBe(false)
  expect(singleHighSource({confidence: 'high', nodes: [{publicKey: R1}]})).toBe(R1)
  expect(singleHighSource({confidence: 'ambiguous', nodes: [{publicKey: R1}]})).toBeNull()
  expect(singleHighSource({confidence: 'high', nodes: []})).toBeNull()
  expect(
    singleHighSource({confidence: 'high', nodes: [{publicKey: R1}, {publicKey: R2}]}),
  ).toBeNull()
  expect(singleHighSource({confidence: 'high', nodes: [{publicKey: R1.slice(0, 20)}]})).toBeNull()
  expect(singleHighSource(null)).toBeNull()
  expect(lastHopFromPath('aabbcc', 1)).toBe('cc')
  expect(lastHopFromPath('', 1)).toBeNull()
  expect(routeLetter(0)).toBe('F')
  expect(routeLetter(1)).toBe('F')
  expect(routeLetter(2)).toBe('D')
  expect(routeLetter(3)).toBe('D')
})

test('ws observation adapter attributes senders and drops 1-byte paths', () => {
  const base = {
    packetHash: 'aaaaaaaaaaaaaaaa',
    packet: {
      payloadType: 5,
      payloadTypeName: 'GRP_TXT',
      routeType: 1,
      routeTypeName: 'FLOOD',
      isFirstObservation: false,
      observationCount: 1,
    },
    observation: {
      observerId: 'uuid-1',
      observerName: 'Obs',
      iata: 'JKG',
      heardAt: NOW,
      rssi: -90,
      snr: 5,
      sourceBroker: 'meshat',
      pathBytes: 'aabbcc',
      pathLength: {raw: '42', hashSize: 2, hopCount: 3},
      propagationTimeMs: 0,
    },
  }
  const dropped = adaptWsObservation(
    {
      ...base,
      observation: {...base.observation, pathLength: {raw: '41', hashSize: 1, hopCount: 2}},
    },
    obsA,
  )
  expect(dropped).toBeNull()
  const kept = adaptWsObservation(base, obsA)!
  expect(kept).toMatchObject({
    observerId: obsA,
    kind: 5,
    route: 'F',
    hops: 3,
    senderId: null,
    lastHop: 'bbcc',
  })
  expect(kept.serverId).toBeNull()
  const resolved = beaconPacketObservationSchema.parse({
    ...base,
    observation: {
      ...base.observation,
      resolvedSource: {confidence: 'high', nodes: [{id: 'node', publicKey: R1}]},
    },
  })
  expect(adaptWsObservation(resolved, obsA)?.senderId).toBe(R1)
})

test('detail observation adapter prefers origin key over resolution', () => {
  const o = {
    id: 4242,
    observerId: 'uuid-1',
    observerName: 'Obs',
    iata: 'JKG',
    heardAt: NOW,
    rssi: -80,
    snr: 9,
    pathBytes: '',
    pathLength: {raw: '00', hashSize: 1, hopCount: 0},
    resolvedSource: {confidence: 'high' as const, nodes: [{id: 'n', name: 'R', publicKey: R2}]},
    resolvedDestination: null,
    sourceBroker: 'meshat',
  }
  const viaOrigin = adaptDetailObservation('bbbbbbbbbbbbbbbb', 4, 'D', R1, obsA, o)!
  expect(viaOrigin.senderId).toBe(R1)
  expect(viaOrigin.lastHop).toBeNull()
  expect(viaOrigin.serverId).toBe(4242)
  const viaResolved = adaptDetailObservation('bbbbbbbbbbbbbbbb', 4, 'D', null, obsA, o)!
  expect(viaResolved.senderId).toBe(R2)
  const dropped = adaptDetailObservation('bbbbbbbbbbbbbbbb', 2, 'F', null, obsA, {
    ...o,
    pathLength: {raw: '41', hashSize: 1, hopCount: 2},
    pathBytes: 'ff',
  })
  expect(dropped).toBeNull()
})

test('shared geography: offsets, radius and antimeridian wrap', () => {
  expect(wrapLongitudeDelta(10)).toBe(10)
  expect(wrapLongitudeDelta(-190)).toBe(170)
  expect(wrapLongitudeDelta(190)).toBe(-170)
  expect(wrapLongitudeDelta(360)).toBe(0)
  const site = {lat: 57.7826, lon: 14.1618, radiusKm: 50}
  expect(offsetKm({lat: 57.7826, lon: 14.1618}, site)).toEqual({eastKm: 0, northKm: 0})
  expect(offsetKm({lat: 58.7826, lon: 14.1618}, site).northKm).toBeCloseTo(111.32, 10)
  expect(withinRadius({lat: 57.7826, lon: 14.1618}, site)).toBe(true)
  expect(withinRadius({lat: null, lon: null}, site)).toBe(false)
  expect(withinRadius({lat: 0, lon: 0}, site)).toBe(false)
  const dateline = {lat: 0, lon: 179.9, radiusKm: 50}
  expect(withinRadius({lat: 0, lon: -179.9}, dateline)).toBe(true)
})

test('observer association anchors to the node radio with explicit linkage', () => {
  const nodeKey = 'cc'.repeat(32)
  const obsKey = 'ee'.repeat(32)
  const obsUuid = '20000000-0000-4000-8000-eeeeeeeeeeee'
  upsertNodes([
    nodeRow(
      beaconNode({
        publicKey: nodeKey,
        name: 'AssocRepeater',
        nodeType: 2,
        nodeTypeName: 'repeater',
      }),
    ),
  ])
  upsertObservers([
    observerRow(beaconObserver({publicKey: obsKey, id: obsUuid, displayName: 'AssocObs'})),
  ])
  setObserverNode(obsUuid, nodeKey, NOW)
  const s = snapshot('connected')
  const anchored = s.nodes.find((n) => n.id === obsKey)
  expect(anchored).toMatchObject({kind: 'observer', assoc: nodeKey, lat: 57.7826, lon: 14.1618})
  const primary = s.nodes.find((n) => n.id === nodeKey)
  expect(primary?.observerIds).toEqual([obsKey])
  // Explicitly positioned observers carry no association.
  const explicit = s.nodes.find((n) => n.id === obsA)
  expect(explicit).toMatchObject({kind: 'observer'})
  expect(explicit?.assoc).toBeUndefined()
  expect(parseSnapshot(JSON.parse(JSON.stringify(s)))).toBeTruthy()
})

test('same-radio observers attach the accessory without a separate node', () => {
  const nodeKey = 'ff'.repeat(32)
  const obsUuid = '30000000-0000-4000-8000-ffffffffffff'
  upsertNodes([
    nodeRow(
      beaconNode({publicKey: nodeKey, name: 'SameRadio', nodeType: 2, nodeTypeName: 'repeater'}),
    ),
  ])
  upsertObservers([
    observerRow(beaconObserver({publicKey: nodeKey, id: obsUuid, displayName: 'SameRadioObs'})),
  ])
  setObserverNode(obsUuid, nodeKey, NOW)
  const s = snapshot('connected')
  expect(s.nodes.filter((n) => n.id === nodeKey)).toHaveLength(1)
  expect(s.nodes.find((n) => n.id === nodeKey)?.observerIds).toEqual([nodeKey])
  expect(parseSnapshot(JSON.parse(JSON.stringify(s)))).toBeTruthy()
})

test('traffic event batches retain different packets on the same geographic link', () => {
  const time = Date.now() - 4000
  const base = {
    serverId: null,
    time,
    observerId: obsA,
    kind: 4,
    route: 'F',
    hops: 0,
    hashSize: 2,
    rssi: -90,
    snr: 7.5,
    senderId: R1,
    lastHop: null,
    resolvedSource: null,
    resolvedConfidence: null,
  }
  const first = {...base, packetHash: 'a1b2c3d4e5f67890'}
  const second = {...base, packetHash: 'a1b2c3d4e5f67891', kind: 2, time: time + 100}
  expect(insertObservations([first, second, first])).toBe(2)
  const s = snapshot('connected')
  const events = s.trafficEvents!.filter((event) => event.id.startsWith('a1b2c3d4e5f6789'))
  expect(events).toHaveLength(2)
  expect(events.map((event) => event.payloadType)).toEqual([4, 2])
  expect(events.every((event) => event.from === R1 && event.to === obsA)).toBe(true)
  expect(s.links.filter((link) => link.from === R1 && link.to === obsA)).toHaveLength(1)
  expect(parseSnapshot(JSON.parse(JSON.stringify(s))).trafficEvents).toEqual(s.trafficEvents!)
})

test('regional snapshots and live events use actual reception IATA, including a roaming observer', () => {
  const west = 'ab'.repeat(32)
  const east = 'ba'.repeat(32)
  const t = Date.now()
  upsertNodes([
    nodeRow(
      beaconNode({
        publicKey: west,
        iatas: [
          {iata: 'JKG', lastHeard: t},
          {iata: 'STO', lastHeard: t},
        ],
      }),
    ),
    nodeRow(
      beaconNode({
        publicKey: east,
        lat: 59.3,
        lng: 18.1,
        iatas: [{iata: 'STO', lastHeard: t}],
      }),
    ),
  ])
  const base = {
    serverId: null,
    time: t,
    observerId: obsA,
    kind: 4,
    route: 'F',
    hops: 0,
    hashSize: 2,
    rssi: -80,
    snr: 8,
    senderId: west,
    lastHop: null,
    resolvedSource: null,
    resolvedConfidence: null,
    live: true,
    receivedAt: t,
  }
  const jkg = {...base, packetHash: 'ab'.repeat(8), iata: 'JKG'}
  const sto = {...base, snr: -12, packetHash: 'ba'.repeat(8), iata: 'STO'}
  insertObservations([jkg, sto])
  const a = snapshot('connected', false, 'JKG')
  const b = snapshot('connected', false, 'STO')
  const both = snapshot('connected', false, 'JKG,STO')
  expect(a.nodes.some((n) => n.id === east)).toBe(false)
  expect(a.qualityLinks?.find((link) => [link.from, link.to].includes(west))?.quality?.snr).toBe(8)
  expect(b.qualityLinks?.find((link) => [link.from, link.to].includes(west))?.quality?.snr).toBe(
    -12,
  )
  expect(a.directorSubjects).toBeUndefined()
  expect(b.nodes.some((n) => n.id === east)).toBe(true)
  expect(a.recent.some((r) => r.packetHash === jkg.packetHash)).toBe(true)
  expect(a.recent.some((r) => r.packetHash === sto.packetHash)).toBe(false)
  expect(b.recent.some((r) => r.packetHash === sto.packetHash)).toBe(true)
  expect(b.recent.some((r) => r.packetHash === jkg.packetHash)).toBe(false)
  expect(
    both.recent.filter((r) => r.packetHash === jkg.packetHash || r.packetHash === sto.packetHash),
  ).toHaveLength(2)
  expect(a.trafficEvents?.some((r) => r.packetRef?.startsWith(sto.packetHash))).toBe(false)
  expect(b.trafficEvents?.some((r) => r.packetRef?.startsWith(jkg.packetHash))).toBe(false)
  expect(
    liveTrafficEvents([jkg, sto], a.nodes, t, 'JKG').map((r) => r.packetRef?.split('@')[0]),
  ).toEqual([jkg.packetHash])
})

test('MeshMapper enrichment is optional, persisted and filtered by its own IATA', () => {
  const id = 'ef'.repeat(32)
  upsertNodes([
    nodeRow(
      beaconNode({
        publicKey: id,
        iatas: [
          {iata: 'JKG', lastHeard: NOW},
          {iata: 'GOT', lastHeard: NOW},
        ],
        radio: '869.618,62.5,8',
        meshmapper: {iata: 'JKG', scopes: [{scope: 'se-jkp'}]},
      }),
    ),
  ])
  upsertNodes([nodeRow(beaconNode({publicKey: id, iatas: [{iata: 'JKG', lastHeard: NOW}]}))])
  expect(snapshot('connected', false, 'JKG').nodes.find((n) => n.id === id)?.details).toMatchObject(
    {radio: '869.618,62.5,8', meshmapper: {iata: 'JKG', scopes: ['se-jkp']}},
  )
  expect(
    snapshot('connected', false, 'GOT').nodes.find((n) => n.id === id)?.details?.meshmapper,
  ).toBeUndefined()
})
