import {expect, test} from 'bun:test'
import {generateKeyPairSync, sign} from 'node:crypto'
import {decodeAdvert, decodeFrame, parseMessage} from '../backend/protocol'

const key = 'ab'.repeat(32),
  topic = 'meshcore/JKG/' + key + '/'
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v))
test('firmware flood and transport path metadata', () => {
  expect(decodeFrame('1102aabb01')?.path).toEqual(['aa', 'bb'])
  expect(decodeFrame('100102030441aabb01')?.path).toEqual(['aabb'])
  expect(decodeFrame('11ff01')).toBeNull()
  expect(decodeFrame('1141aa')).toBeNull()
})
test('packets use firmware string RSSI and SNR; TX and raw ignored', () => {
  const p = {
    origin_id: key.toUpperCase(),
    origin: 'Observer',
    type: 'PACKET',
    direction: 'rx',
    raw: '110001',
    SNR: '7.5',
    RSSI: '-92',
    hash: 'abcdef0123456789',
  }
  const result = parseMessage(topic + 'packets', bytes(p))
  expect(result?.type).toBe('packet')
  if (result?.type === 'packet') {
    expect(result.snr).toBe(7.5)
    expect(result.rssi).toBe(-92)
  }
  expect(parseMessage(topic + 'packets', bytes({...p, direction: 'tx'}))).toBeNull()
  expect(parseMessage(topic + 'raw', bytes(p))).toBeNull()
  expect(parseMessage(topic + 'packets', bytes({...p, origin_id: 'cd'.repeat(32)}))).toBeNull()
})
test('status stats and neighbor report with unknown age', () => {
  const s = parseMessage(
    topic + 'status',
    bytes({origin_id: key, status: 'online', firmware_version: '1.0', stats: {battery_mv: 4100}}),
  )
  expect(s?.type === 'status' && s.batteryMv).toBe(4100)
  const n = parseMessage(
    topic + 'neighbors',
    bytes({
      origin_id: key,
      neighbors: [{pubkey: 'cd'.repeat(32), heard_secs_ago: null, snr: 3}],
      truncated: true,
    }),
  )
  expect(n?.type === 'neighbors' && n.neighbors[0]?.heard_secs_ago).toBeNull()
})
test('signed infrastructure advert; tamper rejection', () => {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519')
  const id = publicKey.export({format: 'der', type: 'spki'}).subarray(-32)
  const ts = Buffer.alloc(4)
  ts.writeUInt32LE(1700000000)
  const app = Buffer.alloc(13)
  app[0] = 0x92
  app.writeInt32LE(57782600, 1)
  app.writeInt32LE(14161800, 5)
  app.write('Test', 9)
  const sig = sign(null, Buffer.concat([id, ts, app]), privateKey)
  const p = Buffer.concat([id, ts, sig, app])
  expect(decodeAdvert(p)).toMatchObject({
    kind: 'repeater',
    name: 'Test',
    lat: 57.7826,
    lon: 14.1618,
  })
  p[p.length - 1] ^= 1
  expect(decodeAdvert(p)).toBeNull()
})
