import {PNG} from 'pngjs'

// Original synthetic geography. Coordinates are local east/south metres in
// a Mercator frame anchored at this WGS84 point, not surveyed Swedish features.
export const WORLD = {id: 'synthetic-neighbourhood-v1', lat: 57.7826, lon: 14.1618, radiusKm: 1}
const lat = (WORLD.lat * Math.PI) / 180
const origin = [(WORLD.lon + 180) / 360, (1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2]
const spanM = 2 * Math.PI * 6378137 * Math.cos(lat)
const extent = 4096
const size = 256
type Point = [number, number]
export type Tile = {z: number; x: number; y: number}

export function tileAt(east: number, south: number, z: number): Tile {
  const scale = 2 ** z
  return {
    z,
    x: Math.floor((origin[0] + east / spanM) * scale),
    y: Math.floor((origin[1] + south / spanM) * scale),
  }
}

function tileFrame({z, x, y}: Tile) {
  const scale = 2 ** z
  return {
    left: (x / scale - origin[0]) * spanM,
    top: (y / scale - origin[1]) * spanM,
    width: spanM / scale,
  }
}

export function elevationAt(east: number, south: number): number {
  const hill = (x: number, y: number, radius: number) =>
    Math.exp(-((east - x) ** 2 + (south - y) ** 2) / radius ** 2)
  return 92 + 88 * hill(-520, -650, 540) + 56 * hill(680, -300, 450) - 19 * hill(-330, 290, 330)
}

export function terrainTile(tile: Tile): Buffer {
  const {left, top, width} = tileFrame(tile)
  const png = new PNG({width: size, height: size})
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const height = elevationAt(
        left + ((x + 0.5) * width) / size,
        top + ((y + 0.5) * width) / size,
      )
      const value = Math.floor((height + 32768) * 256)
      const i = (y * size + x) * 4
      png.data[i] = value >> 16
      png.data[i + 1] = (value >> 8) & 255
      png.data[i + 2] = value & 255
      png.data[i + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

const box = (x: number, y: number, w: number, h: number): Point[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
]
const oval = (x: number, y: number, w: number, h: number): Point[] =>
  Array.from({length: 24}, (_, i) => {
    const a = (i * Math.PI) / 12
    return [x + Math.cos(a) * w, y + Math.sin(a) * h]
  })
type Shape = {type: 2 | 3; paths: Point[][]; properties: Record<string, string | number>}
const polygon = (outer: Point[], properties: Shape['properties'], hole?: Point[]): Shape => ({
  type: 3,
  paths: hole ? [outer, [...hole].reverse()] : [outer],
  properties,
})
const road = (from: Point, to: Point, props: Shape['properties'] = {}): Shape => ({
  type: 2,
  paths: [[from, to]],
  properties: {class: 'residential', ...props},
})

const village = Array.from({length: 28}, (_, i) => {
  const x = (i % 7) * 47 - 94
  const y = Math.floor(i / 7) * 47 - 128
  return polygon(box(x, y, 13 + (i % 3) * 3, 10 + (i % 2) * 4), {
    class: 'building',
    render_height: 6 + (i % 5) * 2,
    render_min_height: 0,
    roof_shape: i % 2 ? 'gabled' : 'flat',
  })
})
const layers: Record<string, Shape[]> = {
  landcover: [
    polygon(oval(-350, -420, 470, 240), {class: 'wood'}),
    polygon(oval(420, 260, 275, 175), {class: 'wood'}),
    polygon(box(-30, 80, 212, 110), {class: 'grass'}),
  ],
  landuse: [polygon(box(-120, -150, 360, 180), {class: 'residential'})],
  water: [polygon(oval(-330, 290, 390, 240), {class: 'lake'}, oval(-290, 245, 50, 37))],
  transportation: [
    road([-990, -110], [510, -110]),
    road([38, -250], [38, 390]),
    road([38, -63], [280, -63]),
    road([-420, 0], [-420, 560], {class: 'secondary', brunnel: 'bridge', layer: 1}),
    ...oval(280, -63, 24, 24).map((p, i, r) => road(p, r[(i + 1) % r.length], {class: 'service'})),
  ],
  building: village,
}

// Clip convex fixture rings and the individual road segments at exact tile
// edges. Shared boundaries round identically on neighbouring tiles.
function clip(points: Point[], closed: boolean): Point[] {
  let result = points
  for (const [axis, edge, sign] of [
    [0, 0, 1],
    [0, extent, -1],
    [1, 0, 1],
    [1, extent, -1],
  ]) {
    if (!result.length) break
    const inside = (p: Point) => (p[axis] - edge) * sign >= 0
    const cross = (a: Point, b: Point): Point => {
      const t = (edge - a[axis]) / (b[axis] - a[axis])
      return axis === 0 ? [edge, a[1] + t * (b[1] - a[1])] : [a[0] + t * (b[0] - a[0]), edge]
    }
    const next: Point[] = []
    let prev = closed ? result.at(-1)! : result[0]
    for (const p of result) {
      if (inside(p) !== inside(prev)) next.push(cross(prev, p))
      if (inside(p)) next.push(p)
      prev = p
    }
    result = next
  }
  return result
    .map(([x, y]): Point => [Math.round(x), Math.round(y)])
    .filter(([x, y], i, a) => i === 0 || a[i - 1][0] !== x || a[i - 1][1] !== y)
}

function varint(value: number): number[] {
  const bytes = []
  while (value >= 128) {
    bytes.push((value % 128) + 128)
    value = Math.floor(value / 128)
  }
  return [...bytes, value]
}
const integer = (field: number, value: number) => [field * 8, ...varint(value)]
const message = (field: number, bytes: Uint8Array | number[]) => [
  field * 8 + 2,
  ...varint(bytes.length),
  ...bytes,
]
const str = (field: number, value: string) => message(field, Buffer.from(value))
const zigzag = (n: number) => (n >= 0 ? 2 * n : -2 * n - 1)

export function vectorTile(tile: Tile): Uint8Array {
  const {left, top, width} = tileFrame(tile)
  const convert = ([x, y]: Point): Point => [
    ((x - left) * extent) / width,
    ((y - top) * extent) / width,
  ]
  const output: number[] = []
  for (const [layer, shapes] of Object.entries(layers)) {
    const keys: string[] = []
    const values: (string | number)[] = []
    const features: number[] = []
    for (const shape of shapes) {
      const paths = shape.paths.map((path) => clip(path.map(convert), shape.type === 3))
      const minimum = shape.type === 3 ? 3 : 2
      if (paths[0].length < minimum) continue
      const geometry: number[] = []
      let x = 0,
        y = 0
      for (const path of paths.filter((p) => p.length >= minimum)) {
        geometry.push(9)
        for (const [i, [nx, ny]] of path.entries()) {
          if (i === 1) geometry.push((path.length - 1) * 8 + 2)
          geometry.push(zigzag(nx - x), zigzag(ny - y))
          x = nx
          y = ny
        }
        if (shape.type === 3) geometry.push(15)
      }
      const tags: number[] = []
      for (const [key, value] of Object.entries(shape.properties)) {
        if (!keys.includes(key)) keys.push(key)
        if (!values.includes(value)) values.push(value)
        tags.push(keys.indexOf(key), values.indexOf(value))
      }
      features.push(
        ...message(2, [
          ...message(2, tags.flatMap(varint)),
          ...integer(3, shape.type),
          ...message(4, geometry.flatMap(varint)),
        ]),
      )
    }
    // A named layer with zero features is a valid, cacheable empty tile.
    output.push(
      ...message(3, [
        ...str(1, layer),
        ...features,
        ...keys.flatMap((k) => str(3, k)),
        ...values.flatMap((v) => message(4, typeof v === 'string' ? str(1, v) : integer(4, v))),
        ...integer(5, extent),
        ...integer(15, 2),
      ]),
    )
  }
  return Uint8Array.from(output)
}
