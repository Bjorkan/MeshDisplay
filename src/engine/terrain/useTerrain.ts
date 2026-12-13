import {useMemo} from 'react'
import {useQuery} from '@tanstack/react-query'
import {parseTerrainGrid, parseTerrainInfo, type TerrainGrid} from '../../shared/api'
import type {GridBounds} from '../geo/projection'

async function fetchJson(url: string): Promise<unknown> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`Terrain request failed: ${r.status}`)
  return r.json()
}

export function useTerrainInfo() {
  return useQuery({
    queryKey: ['terrain-info'],
    queryFn: async () => parseTerrainInfo(await fetchJson('/api/terrain/info')),
    staleTime: 60000,
    retry: 1,
    refetchInterval: (query) => (query.state.status === 'error' ? 15000 : false),
  })
}

export type TerrainState = {
  grid: TerrainGrid | null
  bounds: GridBounds
}

/** Site-covering height grid. Undefined while loading or when terrain is off; null grid means flat fallback. */
export function useTerrainGrid(site: {lat: number; lon: number; radiusKm: number}) {
  const info = useTerrainInfo()
  const dLat = site.radiusKm / 111.32
  const dLon = site.radiusKm / (111.32 * Math.cos((site.lat * Math.PI) / 180))
  const bounds = useMemo<GridBounds>(
    () => ({
      minLon: site.lon - dLon,
      minLat: Math.max(-85, site.lat - dLat),
      maxLon: site.lon + dLon,
      maxLat: Math.min(85, site.lat + dLat),
    }),
    [site.lon, site.lat, dLon, dLat],
  )
  const grid = useQuery({
    queryKey: ['terrain-grid', bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat],
    queryFn: async () => {
      const params = new URLSearchParams({
        minLon: String(bounds.minLon),
        minLat: String(bounds.minLat),
        maxLon: String(bounds.maxLon),
        maxLat: String(bounds.maxLat),
        size: '48',
      })
      const result = parseTerrainGrid(await fetchJson(`/api/terrain/grid?${params}`))
      if (!result.complete) throw new Error('Terrain temporarily incomplete')
      return result
    },
    staleTime: 300000,
    retry: 1,
    refetchInterval: (query) => (query.state.status === 'error' ? 15000 : false),
    enabled: info.data?.enabled === true,
  })
  if (info.data?.enabled !== true) return {grid: null, bounds} as TerrainState
  if (!grid.data || !grid.data.complete) return {grid: null, bounds} as TerrainState
  return {grid: grid.data, bounds} as TerrainState
}
