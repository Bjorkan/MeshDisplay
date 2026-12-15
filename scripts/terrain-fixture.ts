import {PNG} from 'pngjs'

const size = 512
const png = new PNG({width: size, height: size})
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const height =
      150 + 125 * Math.sin((x / size) * Math.PI * 2) * Math.cos((y / size) * Math.PI * 2)
    const value = height + 32768
    const i = (y * size + x) * 4
    png.data[i] = Math.floor(value / 256)
    png.data[i + 1] = Math.floor(value % 256)
    png.data[i + 2] = Math.floor((value % 1) * 256)
    png.data[i + 3] = 255
  }
}
const tile = new Uint8Array(PNG.sync.write(png))

// A tiny deterministic MVT encoder for visual fixtures, not a production tile server.
const varint = (n: number): number[] => {
  const bytes: number[] = []
  while (n > 127) {
    bytes.push((n % 128) | 128)
    n = Math.floor(n / 128)
  }
  bytes.push(n)
  return bytes
}
const integer = (field: number, n: number) => [...varint(field * 8), ...varint(n)]
const data = (field: number, bytes: number[]) => [
  ...varint(field * 8 + 2),
  ...varint(bytes.length),
  ...bytes,
]
const string = (field: number, value: string) => data(field, [...new TextEncoder().encode(value)])
const zigzag = (n: number) => (n >= 0 ? n * 2 : -n * 2 - 1)
function geometryCommands(type: number, points: number[][]) {
  let x = 0
  let y = 0
  const geometry = [9]
  for (let i = 0; i < points.length; i++) {
    if (i === 1) geometry.push((points.length - 1) * 8 + 2)
    const [nx, ny] = points[i]!
    geometry.push(zigzag(nx! - x), zigzag(ny! - y))
    x = nx!
    y = ny!
  }
  if (type === 3) geometry.push(15)
  return geometry
}

function layer(
  name: string,
  type: number,
  points: number[][],
  key: string,
  value: string | number,
  additional: Record<string, string | number> = {},
  featureId = 1,
) {
  const geometry = geometryCommands(type, points)
  const properties = Object.entries({[key]: value, ...additional})
  const tags = properties.flatMap((_, i) => [...varint(i), ...varint(i)])
  return data(3, [
    ...string(1, name),
    ...data(2, [
      ...integer(1, featureId),
      ...data(2, tags),
      ...integer(3, type),
      ...data(4, geometry.flatMap(varint)),
    ]),
    ...properties.flatMap(([name]) => string(3, name)),
    ...properties.flatMap(([, v]) => data(4, typeof v === 'string' ? string(1, v) : integer(4, v))),
    ...integer(5, 4096),
    ...integer(15, 2),
  ])
}
function denseBuildings(tileId: number) {
  const values = [9, 18, 'gabled', 'flat']
  const features: number[] = []
  for (let i = 0; i < 600; i++) {
    const x = 120 + (i % 25) * 148
    const y = 110 + Math.floor(i / 25) * 155
    const w = i % 7 === 0 ? 105 : 28 + (i % 4) * 12
    const d = i % 7 === 0 ? 120 : 36 + (i % 3) * 12
    const points = [
      [x, y],
      [x + w, y],
      [x + w, y + d],
      [x, y + d],
    ]
    features.push(
      ...data(2, [
        ...integer(1, tileId * 1024 + i),
        ...data(2, [0, i % 7 === 0 ? 1 : 0, 1, i % 7 === 0 ? 3 : 2]),
        ...integer(3, 3),
        ...data(4, geometryCommands(3, points).flatMap(varint)),
      ]),
    )
  }
  return data(3, [
    ...string(1, 'building'),
    ...features,
    ...['render_height', 'roof_shape'].flatMap((key) => string(3, key)),
    ...values.flatMap((v) => data(4, typeof v === 'string' ? string(1, v) : integer(4, v))),
    ...integer(5, 4096),
    ...integer(15, 2),
  ])
}

function vectorForTile(featureId: number, dense = false) {
  const encodeLayer = (
    name: string,
    type: number,
    points: number[][],
    key: string,
    value: string | number,
    additional: Record<string, string | number> = {},
  ) => layer(name, type, points, key, value, additional, featureId)
  return new Uint8Array([
    ...encodeLayer(
      'landuse',
      3,
      [
        [1800, 1700],
        [2300, 1700],
        [2300, 2400],
        [1800, 2400],
      ],
      'class',
      'residential',
    ),
    ...encodeLayer(
      'landcover',
      3,
      [
        [0, 0],
        [1800, 0],
        [1800, 1600],
        [0, 1600],
      ],
      'class',
      'wood',
    ),
    ...encodeLayer(
      'water',
      3,
      [
        [2500, 0],
        [3100, 0],
        [3400, 4096],
        [2500, 4096],
      ],
      'class',
      'lake',
    ),
    ...encodeLayer(
      'transportation',
      2,
      [
        [0, 2000],
        [1800, 2300],
        [4096, 2500],
      ],
      'class',
      'primary',
    ),
    ...(dense
      ? denseBuildings(featureId)
      : encodeLayer(
          'building',
          3,
          [
            [1900, 1900],
            [2000, 1900],
            [2000, 2000],
            [1900, 2000],
          ],
          'render_height',
          20,
          {render_min_height: 0, roof_shape: 'gabled', roof_height: 4, roof_color: '#9c4939'},
        )),
  ])
}
const origin = 'http://127.0.0.1:3001'
const headers = {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'}
const zero = new PNG({width: size, height: size})
for (let i = 0; i < zero.data.length; i += 4) {
  zero.data[i] = 128
  zero.data[i + 3] = 255
}
const seaLevel = new Uint8Array(PNG.sync.write(zero))
let flat = false
let blocked = false
let dense = false
Bun.serve({
  hostname: '127.0.0.1',
  port: 3001,
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/control' && request.method === 'POST') {
      blocked = url.searchParams.get('blocked') === 'true'
      dense = url.searchParams.get('dense') === 'true'
      flat = url.searchParams.get('flat') === 'true'
      return Response.json({blocked, flat, dense}, {headers})
    }
    if (['/dem.json', '/vector.json'].includes(url.pathname)) {
      const dem = url.pathname === '/dem.json'
      return Response.json(
        {
          tilejson: '2.2.0',
          tiles: [
            origin +
              (dem
                ? '/dem/{z}/{x}/{y}.png'
                : '/vector/{z}/{x}/{y}.pbf'),
          ],
          minzoom: 0,
          maxzoom: dem ? 16 : 14,
          attribution: dem ? 'Synthetic terrain fixture' : 'Synthetic vector fixture',
          ...(dem
            ? {}
            : {
                vector_layers: [
                  'landuse',
                  'landcover',
                  'water',
                  'transportation',
                  'building',
                ].map((id) => ({
                  id,
                  fields: {},
                })),
              }),
        },
        {headers},
      )
    }
    if (url.pathname.startsWith('/vector/')) {
      const [z, x, y] = url.pathname
        .split('/')
        .slice(2)
        .join('/')
        .slice(0, -4)
        .split('/')
        .map(Number)
      if (z == null || x == null || y == null || !Number.isInteger(z) || z < 0 || z > 14)
        return new Response('Invalid fixture tile', {status: 400, headers})
      const tileId = (4 ** z - 1) / 3 + x * 2 ** z + y + 1
      return new Response(vectorForTile(tileId, dense && z >= 13), {
        headers: {...headers, 'Content-Type': 'application/x-protobuf'},
      })
    }
    if (blocked) return new Response('Synthetic outage', {status: 503, headers})
    return new Response(flat ? seaLevel : tile, {
      headers: {...headers, 'Content-Type': 'image/png'},
    })
  },
})
