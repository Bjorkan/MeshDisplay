import {useEffect, useMemo, useRef, useState} from 'react'
import * as THREE from 'three'
import {
  Buildings,
  Map,
  ROAD_KINDS,
  ROAD_WIDTHS,
  Roads,
  Vegetation,
  VectorTiles,
  Water,
  type MapLayer,
} from 'three-map-terrain'
import {
  LEGACY_UNITS_PER_METER,
  tileWidthMeters,
  VECTOR_SOURCE_MIN_ZOOM,
  zoomForSiteRadius,
} from '../geo/geographic'
import {useTerrainInfo} from './useTerrain'

export type GeographicStatus = {
  /** Library map instance, or null while loading/disabled/failed. */
  map: Map | null
  ready: boolean
  error: string | null
  /** Legacy scene units per library unit (scales library terrain into km space). */
  scaleK: number
  zoom: number
  progress: number
}

const TILE_SIZE = 600
const TILE_SEGMENTS = 64
const N_TILES = 3
const SKIRT_M = 150
const EXAGGERATION = 3
/** OpenMapTiles schema, as served by the same-origin vector proxy. */
const VECTOR_MAX_ZOOM = 14
const VECTOR_ATTRIBUTION_FALLBACK =
  '© OpenMapTiles © OpenStreetMap contributors. Tiles: OpenFreeMap.'

/**
 * PR1 adapter: hosts the pinned `three-map-terrain` engine behind the
 * legacy kilometre scene so stations, arcs and labels keep working while
 * the terrain source moves from a single 48x48 grid to tiled Terrarium.
 *
 * Same-origin PNGs (`/api/terrain/tiles/{z}/{x}/{y}.png`) reuse the
 * backend disk cache and Terrarium decoding contract; the library is told
 * `encoding: 'terrarium'` so it never misreads the pixels as Terrain-RGB.
 * No imagery layer in PR1 (`source: { api: 'none' }`): muted lambert color,
 * real geometry first, vector overlays in PR2.
 *
 * Coordinate bridge: the library builds Z-up terrain in its own units
 * (metresPerUnit = tileWidthMeters / TILE_SIZE). This component wraps
 * `map.terrain` in `<group rotation-x={-PI/2} scale={k}>` with
 * `k = metresPerUnit * LEGACY_UNITS_PER_METER`, so a library point
 * (x east, y north, z up) lands at legacy (X east, Y up, Z south) in
 * kilometres — the same space `projection.ts` uses. Vertical therefore
 * stays `(heightM / 1000) * EXAGGERATION`, matching the old grid.
 */
export function useGeographicWorld(site: {lat: number; lon: number; radiusKm: number}) {
  const info = useTerrainInfo()
  const [map, setMap] = useState<Map | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const disposed = useRef(false)

  const zoom = useMemo(
    () => zoomForSiteRadius(site.radiusKm, site.lat, N_TILES, info.data?.maxZoom ?? 15),
    [site.radiusKm, site.lat, info.data?.maxZoom],
  )
  const metersPerUnit = useMemo(() => tileWidthMeters(site.lat, zoom) / TILE_SIZE, [site.lat, zoom])
  const scaleK = metersPerUnit * LEGACY_UNITS_PER_METER

  // A failed provider (or a blocked tile route in tests) must not wedge
  // the world: retry on a slow cadence until tiles load, mirroring the
  // legacy grid query's 15 s refetch. Cleanup cancels pending retries.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    disposed.current = false
    setReady(false)
    setError(null)
    setProgress(0)
    if (info.data?.enabled !== true) return
    const vectorsOn = info.data?.vectorEnabled === true
    let cancelled = false
    let active: Map | null = null
    let layers: MapLayer[] = []
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const timer = setTimeout(() => {
      try {
        active = new Map({
          source: {api: 'none'},
          elevation: {
            url: '/api/terrain/tiles/{z}/{x}/{y}.png',
            encoding: 'terrarium',
            maxZoom: info.data?.maxZoom ?? 15,
            attribution: info.data?.attribution ?? 'Terrain: AWS Terrain Tiles (Terrarium)',
          },
          location: {lat: site.lat, lon: site.lon},
          options: {
            nTiles: N_TILES,
            zoom,
            tileSize: TILE_SIZE,
            tileSegments: TILE_SEGMENTS,
            exaggeration: EXAGGERATION,
            baseAltitude: 0,
            skirt: SKIRT_M,
          },
          material: {color: '#2c4436', lights: true, fog: true},
        })
        if (vectorsOn) {
          const shared = new VectorTiles({
            url: '/api/vectors/tiles/{z}/{x}/{y}.pbf',
            schema: 'openmaptiles',
            maxZoom: VECTOR_MAX_ZOOM,
            attribution: info.data?.vectorAttribution ?? VECTOR_ATTRIBUTION_FALLBACK,
          })
          const water = new Water({
            // Source minZoom must stay at or below the shallowest map zoom
            // (VECTOR_SOURCE_MIN_ZOOM): the library default of 14 refuses
            // source tiles >2 levels deeper than the terrain tile, which
            // silently empties every layer at regional zooms. Layer-level
            // `minZoom: zoom` below only gates drawing, not fetching.
            source: {tiles: shared, minZoom: VECTOR_SOURCE_MIN_ZOOM},
            material: {color: '#536678'},
            minZoom: zoom,
          })
          const roads = new Roads({
            source: {tiles: shared, minZoom: VECTOR_SOURCE_MIN_ZOOM},
            kinds: ROAD_KINDS,
            widths: ROAD_WIDTHS,
            bridges: true,
            highlightColor: '#63e1ff',
            minZoom: zoom,
          })
          const buildings = new Buildings({
            source: {tiles: shared, minZoom: VECTOR_SOURCE_MIN_ZOOM},
            edges: true,
            clip: true,
            featureColors: false,
            highlightColor: '#63e1ff',
            // Documented estimate for footprints without height data
            // (Swedish detached houses): labelled as estimate, never measured.
            defaultHeight: 8,
            minZoom: zoom,
          })
          const vegetation = new Vegetation({
            source: {tiles: shared, minZoom: VECTOR_SOURCE_MIN_ZOOM},
            avoid: [water, roads, buildings],
            clearance: 4,
            spacing: (z) => (z < 12 ? 18 : 9),
            treeHeights: [6, 14],
            bushHeights: [1, 3],
            maxPerTile: 6000,
            highlightColor: '#63e1ff',
            maxDistance: (part) => (part === 'trunks' ? 1500 : 4000),
            minZoom: zoom,
          })
          layers = [water, roads, buildings, vegetation]
          for (const layer of layers) active.addLayer(layer)
        }
        if (disposed.current || cancelled) {
          for (const layer of layers) active.removeLayer(layer)
          active.clean()
          return
        }
        setMap(active)
        setProgress(0.1)
        void active
          .init(() => {
            if (!cancelled) setProgress(0.5)
          })
          .then(() => active!.whenReady())
          .then(() => {
            if (cancelled || disposed.current) return
            setProgress(1)
            setReady(true)
          })
          .catch((e) => {
            if (cancelled) return
            setError(e instanceof Error ? e.message : 'Terrain failed to load')
            // Provider outage: try again in 10 s. The flat fallback stays
            // visible meanwhile; a recovered provider heals without reload.
            retryTimer = setTimeout(() => {
              if (!cancelled) setAttempt((n) => n + 1)
            }, 10000)
          })
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Terrain failed to start')
      }
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
      if (retryTimer) clearTimeout(retryTimer)
      if (active) {
        for (const layer of layers) active.removeLayer(layer)
        active.clean()
      }
      setMap(null)
    }
  }, [
    info.data?.enabled,
    info.data?.maxZoom,
    info.data?.attribution,
    info.data?.vectorEnabled,
    info.data?.vectorAttribution,
    site.lat,
    site.lon,
    zoom,
    attempt,
  ])

  useEffect(
    () => () => {
      disposed.current = true
    },
    [],
  )

  return {map, ready, error, scaleK, zoom, progress} as GeographicStatus
}

export function GeographicTerrain({status}: {status: GeographicStatus}) {
  useEffect(() => {
    const terrain = status.map?.terrain
    if (!terrain) return
    // Lambert tile materials receive the sun rig's shadows; tiles never
    // cast (regional self-shadowing stays off for perf and acne).
    terrain.traverse((o) => {
      if ('isMesh' in o && (o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh
        mesh.receiveShadow = true
        mesh.castShadow = false
      }
    })
  }, [status.map, status.ready])
  if (!status.map) return null
  return (
    <group rotation-x={-Math.PI / 2} scale={status.scaleK}>
      <primitive object={status.map.terrain} />
    </group>
  )
}

/** World Y (legacy km units, exaggerated) for a library terrain position. */
export function libraryZToLegacyY(zLib: number, scaleK: number): number {
  return zLib * scaleK
}

/**
 * Synchronous ground height for stations. Prefers the rendered tile
 * surface so masts sit exactly on what the camera sees; falls back to
 * null (caller keeps the legacy grid or 0) while the tile loads.
 * Never invents a height: unknown stays unknown.
 */
export function groundYForNode(
  map: Map | null,
  scaleK: number,
  lat: number | null,
  lon: number | null,
  fallbackY: number,
): number {
  if (!map || lat === null || lon === null) return fallbackY
  try {
    const p = map.getTerrainPositionSync({lat, lon}, {loadTile: true})
    if (!p) return fallbackY
    return libraryZToLegacyY(p.z, scaleK)
  } catch {
    return fallbackY
  }
}
