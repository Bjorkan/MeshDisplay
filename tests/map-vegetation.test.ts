import {expect, test} from 'bun:test'
import {archiveSource, landscapeStyle} from '../src/engine/map/style'
import {DEFAULT_DEM_URL, DEFAULT_VECTOR_URL, mapConfigSchema} from '../src/shared/mapConfig'

test('woodland and infrastructure are direct native vector sources', () => {
  const config = mapConfigSchema.parse({
    terrainEnabled: true,
    vectorEnabled: true,
    demUrl: DEFAULT_DEM_URL,
    vectorUrl: DEFAULT_VECTOR_URL,
    demAttribution: 'DEM',
    vectorAttribution: 'Vector',
    exaggeration: 1,
    woodlandUrl: 'https://example.com/forest.pmtiles',
    infrastructureUrl: 'https://example.com/base.json',
  })
  const style = landscapeStyle(config)
  expect(style.sources.woodland).toMatchObject({
    type: 'vector',
    url: 'pmtiles://https://example.com/forest.pmtiles',
  })
  expect(style.sources['environment-infrastructure']).toMatchObject({
    type: 'vector',
    url: 'https://example.com/base.json',
  })
  expect(archiveSource('https://example.com/base.json')).toBe('https://example.com/base.json')
})

test('ordinary buildings remain available while detailed coverage loads', () => {
  const config = mapConfigSchema.parse({
    terrainEnabled: true,
    vectorEnabled: true,
    demUrl: DEFAULT_DEM_URL,
    vectorUrl: DEFAULT_VECTOR_URL,
    demAttribution: 'DEM',
    vectorAttribution: 'Vector',
    exaggeration: 1,
    buildingsUrl: 'https://example.com/buildings.pmtiles',
  })
  const style = landscapeStyle(config)
  const fallback = style.layers.find((layer) => layer.id === 'building-blocks')
  expect(fallback?.maxzoom).toBeUndefined()
  expect(style.layers.some((layer) => layer.id === 'detailed-walls')).toBe(true)
})
