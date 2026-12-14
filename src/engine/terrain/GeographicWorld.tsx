import {useEffect, useMemo, useRef, useState} from 'react'
import {Map} from 'three-map-terrain'
import {LEGACY_UNITS_PER_METER, tileWidthMeters, zoomForSiteRadius} from '../geo/geographic'
import {useTerrainInfo} from './useTerrain'
import {coverageState, hasUsableGround, missingTiles} from './readiness'
import {terrainWorldOffset, type TileFrame} from '../geo/worldFrame'

export type GeographicStatus = {
  /** Published only after usable initial ground coverage is confirmed. */
  map: Map | null
  ready: boolean
  enabled: boolean
  error: string | null
  /** Legacy scene units per library unit (scales library terrain into km space). */
  scaleK: number
  zoom: number
  progress: number
  coverage: 'disabled' | 'loading' | 'partial' | 'ready' | 'error'
}

const TILE_SIZE = 600
const TILE_SEGMENTS = 64
const N_TILES = 3
const SKIRT_M = 150
const EXAGGERATION = 3
const BASE_ALTITUDE_M = 0
const INIT_TIMEOUT_MS = 30000
const RETRY_DELAY_MS = 10000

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
 * kilometres. A translation puts the exact site at world X/Z zero. Consumers
 * use `tileFrameForStatus` for this same transform. Vertical therefore
 * stays `(heightM / 1000) * EXAGGERATION`, matching the old grid.
 */
export function useGeographicWorld(site: {lat: number; lon: number; radiusKm: number}) {
  const info = useTerrainInfo()
  const [published, setPublished] = useState<{map: Map; frameKey: string} | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [coverage, setCoverage] = useState<GeographicStatus['coverage']>('loading')
  const disposed = useRef(false)

  const zoom = useMemo(
    () => zoomForSiteRadius(site.radiusKm, site.lat, N_TILES, info.data?.maxZoom ?? 15),
    [site.radiusKm, site.lat, info.data?.maxZoom],
  )
  const metersPerUnit = useMemo(() => tileWidthMeters(site.lat, zoom) / TILE_SIZE, [site.lat, zoom])
  const scaleK = metersPerUnit * LEGACY_UNITS_PER_METER
  const frameKey = `${site.lat}/${site.lon}/${zoom}`
  const map = published?.frameKey === frameKey ? published.map : null

  // A failed provider (or a blocked tile route in tests) must not wedge
  // the world: retry on a slow cadence until tiles load, mirroring the
  // legacy grid query's 15 s refetch. Cleanup cancels pending retries.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    disposed.current = false
    setReady(false)
    setError(null)
    setProgress(0)
    setCoverage('loading')
    if (info.data?.enabled !== true) return
    let cancelled = false
    let active: Map | null = null
    let failed = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let deadline: ReturnType<typeof setTimeout> | undefined

    function disposeActive() {
      const current = active
      active = null
      current?.clean()
    }

    function fail(message: string) {
      if (cancelled || failed) return
      failed = true
      clearTimeout(deadline)
      disposeActive()
      setPublished(null)
      setReady(false)
      setProgress(0)
      setError(message)
      setCoverage('error')
      retryTimer = setTimeout(() => {
        if (!cancelled) setAttempt((n) => n + 1)
      }, RETRY_DELAY_MS)
    }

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
            baseAltitude: BASE_ALTITUDE_M,
            skirt: SKIRT_M,
          },
          material: {color: '#2c4436', lights: true, fog: true},
        })
        if (disposed.current || cancelled) {
          disposeActive()
          return
        }
        const candidate = active
        setProgress(0.1)
        deadline = setTimeout(() => fail('Terrain initialization timed out'), INIT_TIMEOUT_MS)
        void candidate
          .init(() => {
            if (!cancelled && !failed) setProgress(0.7)
          })
          .then(() => {
            if (cancelled || disposed.current || failed) return
            // A resolved init() alone is not proof of usable geometry.
            if (
              !hasUsableGround(() =>
                candidate.getTerrainPositionSync({lat: site.lat, lon: site.lon}, {loadTile: false}),
              )
            ) {
              fail('No usable terrain coverage at site centre')
              return
            }
            clearTimeout(deadline)
            setPublished({map: candidate, frameKey})
            const loaded = Object.values(candidate.tileCache).filter(
              (tile) => tile.loaded && tile.mesh.parent === candidate.terrain,
            ).length
            const expected = N_TILES * N_TILES
            setCoverage(coverageState(loaded, expected, true))
            setProgress(Math.min(1, loaded / expected))
            setReady(true)
            // Keep the published map while retrying failed initial tiles in place.
            function recover() {
              if (cancelled || failed) return
              const missing = missingTiles(
                Object.values(candidate.tileCache).map((tile) => ({
                  tile,
                  loaded: tile.loaded,
                  attached: tile.mesh.parent === candidate.terrain,
                })),
              )
              if (!missing.length) return
              void Promise.allSettled(
                missing.map(({tile}) => {
                  candidate.removeTileSegment(tile.x, tile.y)
                  return candidate.addTileSegment(tile.x, tile.y)
                }),
              ).then(() => {
                if (cancelled || failed) return
                const count = Object.values(candidate.tileCache).filter(
                  (tile) => tile.loaded && tile.mesh.parent === candidate.terrain,
                ).length
                setCoverage(coverageState(count, expected, true))
                setProgress(Math.min(1, count / expected))
                // Publish a new status even if the number of loaded tiles is unchanged:
                // seam stitching may have changed existing station ground anchors.
                setPublished({map: candidate, frameKey})
                if (count < expected) retryTimer = setTimeout(recover, RETRY_DELAY_MS)
              })
            }
            if (loaded < expected) retryTimer = setTimeout(recover, RETRY_DELAY_MS)
          })
          .catch((e) => fail(e instanceof Error ? e.message : 'Terrain failed to load'))
      } catch (e) {
        fail(e instanceof Error ? e.message : 'Terrain failed to start')
      }
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
      clearTimeout(retryTimer)
      clearTimeout(deadline)
      disposeActive()
      setPublished(null)
    }
  }, [
    info.data?.enabled,
    info.data?.maxZoom,
    info.data?.attribution,
    site.lat,
    site.lon,
    zoom,
    frameKey,
    attempt,
  ])

  useEffect(
    () => () => {
      disposed.current = true
    },
    [],
  )

  return {
    map,
    ready: ready && map !== null,
    enabled: info.data?.enabled === true,
    error,
    scaleK,
    zoom,
    progress,
    coverage:
      info.data?.enabled !== true ? 'disabled' : map ? coverage : error ? 'error' : 'loading',
  } as GeographicStatus
}

export function GeographicTerrain({status}: {status: GeographicStatus}) {
  const frame = tileFrameForStatus(status)
  if (!status.map || !frame) return null
  return (
    <group
      position={terrainWorldOffset(frame.origin, frame.scaleK)}
      rotation-x={-Math.PI / 2}
      scale={frame.scaleK}
    >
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

/** Bind all geographic consumers to the active map's measured frame. */
export function tileFrameForStatus(status: GeographicStatus): TileFrame | null {
  const map = status.map
  if (!status.enabled || !status.ready || !map) return null
  return {
    scaleK: status.scaleK,
    origin: map.getPosition({...map.geoLocation, alt: BASE_ALTITUDE_M}, {loadTile: false}),
    zoom: status.zoom,
    exaggeration: EXAGGERATION,
    baseAltitudeM: BASE_ALTITUDE_M,
    position: ({lon, lat, heightM}) => map.getPosition({lon, lat, alt: heightM}, {loadTile: false}),
    location: (point) => {
      const p = map.getLocation(point)
      return {lon: p.lon, lat: p.lat, heightM: p.alt}
    },
    ground: ({lon, lat}) => map.getTerrainPositionSync({lon, lat}, {loadTile: false}),
  }
}
