import type {RegionBoundary} from '../src/shared/regionBoundaries'
import {normalizeIatas, regionSchema, regionSite, type Region} from '../src/shared/regions'
import {config, site} from './config'
let items: Region[] = []
let ready = false
export function updateRegionCatalog(rows: Region[]) {
  const next = new Map<string, Region>()
  for (const row of rows) {
    const parsed = regionSchema.safeParse({...row, iata: row.iata.toUpperCase()})
    if (parsed.success) next.set(parsed.data.iata, parsed.data)
  }
  items = [...next.values()].sort((a, b) => a.iata.localeCompare(b.iata)).slice(0, 256)
  ready = true
}
export function regionCatalog() {
  const configured = normalizeIatas(config.BEACON_IATAS) ?? 'all'
  const available = new Set(items.map((item) => item.iata))
  const selection =
    ready && configured !== 'all'
      ? configured
          .split(',')
          .filter((code) => available.has(code))
          .join(',') || 'all'
      : configured
  return {items, ready, defaultSelection: selection}
}
export function siteForScope(scope: string) {
  return scope ? regionSite(scope, items, site) : site
}

const boundaries = new Map<string, RegionBoundary>()
export function updateRegionBoundary(iata: string, geometry: RegionBoundary['geometry'] | null) {
  if (geometry) boundaries.set(iata, {iata, geometry})
  else boundaries.delete(iata)
}
export function boundariesForScope(scope: string) {
  const codes = scope && scope !== 'all' ? scope.split(',') : []
  return {
    boundaries: codes.flatMap((code) => (boundaries.has(code) ? [boundaries.get(code)!] : [])),
    missing: codes.filter((code) => !boundaries.has(code)),
  }
}
