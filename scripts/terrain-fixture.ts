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
function layer(
  name: string,
  type: number,
  points: number[][],
  key: string,
  value: string | number,
) {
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
  return data(3, [
    ...string(1, name),
    ...data(2, [...data(2, [0, 0]), ...integer(3, type), ...data(4, geometry.flatMap(varint))]),
    ...string(3, key),
    ...data(4, typeof value === 'string' ? string(1, value) : integer(4, value)),
    ...integer(5, 4096),
    ...integer(15, 2),
  ])
}
const vector = new Uint8Array([
  ...layer(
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
  ...layer(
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
  ...layer(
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
  ...layer(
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
  ),
])
const origin = 'http://127.0.0.1:3001'
const headers = {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'}
let blocked = false
Bun.serve({
  hostname: '127.0.0.1',
  port: 3001,
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/control' && request.method === 'POST') {
      blocked = url.searchParams.get('blocked') === 'true'
      return Response.json({blocked}, {headers})
    }
    if (url.pathname === '/dem.json' || url.pathname === '/vector.json') {
      const dem = url.pathname === '/dem.json'
      return Response.json(
        {
          tilejson: '2.2.0',
          tiles: [origin + (dem ? '/dem/{z}/{x}/{y}.png' : '/vector/{z}/{x}/{y}.pbf')],
          minzoom: 0,
          maxzoom: dem ? 16 : 14,
          attribution: dem ? 'Synthetic terrain fixture' : 'Synthetic vector fixture',
          ...(dem
            ? {}
            : {
                vector_layers: ['landcover', 'water', 'transportation', 'building'].map((id) => ({
                  id,
                  fields: {},
                })),
              }),
        },
        {headers},
      )
    }
    if (url.pathname.startsWith('/vector/')) {
      return new Response(vector, {headers: {...headers, 'Content-Type': 'application/x-protobuf'}})
    }
    if (blocked) return new Response('Synthetic outage', {status: 503, headers})
    return new Response(tile, {headers: {...headers, 'Content-Type': 'image/png'}})
  },
})
