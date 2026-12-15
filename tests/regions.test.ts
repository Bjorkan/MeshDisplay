import {expect, test} from 'bun:test'
import {normalizeIatas, matchesIata, regionSite} from '../src/shared/regions'
test('IATA selectors normalize, deduplicate and explicitly support all', () => {
  expect(normalizeIatas('jkg,GOT,jkg')).toBe('GOT,JKG')
  expect(normalizeIatas(['jkg', 'sto'])).toBe('JKG,STO')
  expect(normalizeIatas('ALL')).toBe('all')
  expect(normalizeIatas('*')).toBe('all')
  expect(normalizeIatas('JKG,all')).toBeUndefined()
  expect(normalizeIatas('')).toBeUndefined()
  expect(matchesIata('GOT,JKG', 'jkg')).toBe(true)
  expect(matchesIata('GOT', 'JKG')).toBe(false)
})
test('selected Beacon catalog centres determine framing, not the old site radius', () => {
  const items = [
    {iata: 'JKG', displayName: 'Jönköpings län', lat: 57.5, lon: 14.4},
    {iata: 'STO', displayName: 'Stockholms län', lat: 59.8, lon: 17.9},
  ]
  const fallback = {name: 'MeshDisplay', lat: 57.78, lon: 14.16, radiusKm: 50}
  expect(regionSite('JKG', items, fallback)).toMatchObject({
    name: 'Jönköpings län',
    lat: 57.5,
    radiusKm: 100,
  })
  expect(regionSite('all', items, fallback).radiusKm).toBeGreaterThan(200)
})
