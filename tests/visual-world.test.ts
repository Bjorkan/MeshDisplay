import {describe, expect, test} from 'bun:test'
import {PNG} from 'pngjs'
import {decodeVectorTile} from 'three-map-terrain'
import {elevationAt, terrainTile, tileAt, vectorTile} from '../scripts/visual-world'

describe('visual neighbourhood tiles', () => {
  const tile = tileAt(0, 0, 14)
  const decode = (x = tile.x) => decodeVectorTile(vectorTile({...tile, x}))

  test('serves distinct, correctly wound OpenMapTiles layers', () => {
    const layers = decode()
    expect(Object.keys(layers)).toEqual([
      'landcover',
      'landuse',
      'water',
      'transportation',
      'building',
    ])
    expect(layers.building.features).toHaveLength(28)
    expect(layers.building.features[0].properties).toMatchObject({
      render_height: 6,
      roof_shape: 'flat',
    })
    expect(layers.landcover.features.some((f) => f.properties.class === 'wood')).toBe(true)
    expect(layers.transportation.features.some((f) => f.properties.brunnel === 'bridge')).toBe(true)
    const rings = layers.water.features[0].geometry
    expect(rings).toHaveLength(2)
    const area = (ring: number[]) =>
      ring.reduce((s, x, i) => {
        if (i % 2 !== 0) return s
        const n = (i + 2) % ring.length
        return s + x * ring[n + 1] - ring[n] * ring[i + 1]
      }, 0)
    expect(area(rings[0])).toBeGreaterThan(0)
    expect(area(rings[1])).toBeLessThan(0)
    expect(vectorTile(tile)).toEqual(vectorTile(tile))
  })

  test('clips the cross-tile road at a common seam ordinate', () => {
    const seam = (x: number, boundary: number) =>
      decode(x)
        .transportation.features.filter((f) => f.properties.class === 'residential')
        .flatMap((f) => f.geometry)
        .flatMap((line) => line.filter((_, i) => i % 2 === 1 && line[i - 1] === boundary))
    expect(seam(tile.x - 1, 4096)).toHaveLength(1)
    expect(seam(tile.x, 0)).toEqual(seam(tile.x - 1, 4096))
  })

  test('encodes deterministic Terrarium with continuous shared terrain', () => {
    const png = terrainTile(tile)
    const left = PNG.sync.read(terrainTile({...tile, x: tile.x - 1}))
    const middle = PNG.sync.read(png)
    expect(png.equals(terrainTile(tile))).toBe(true)
    const at = (data: Buffer, x: number, y: number) => {
      const i = (y * 256 + x) * 4
      return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768
    }
    expect(Math.abs(at(left.data, 255, 75) - at(middle.data, 0, 75))).toBeLessThan(2)
    expect(elevationAt(-520, -650)).toBeGreaterThan(elevationAt(-330, 290) + 60)
  })
})
