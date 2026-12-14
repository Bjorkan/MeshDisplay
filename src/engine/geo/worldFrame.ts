import {
  MAX_MERCATOR_LAT,
  LEGACY_UNITS_PER_METER,
  localMetersToWgs84,
  wgs84ToLocalMeters,
  type SiteOrigin,
} from './geographic'
import {TERRAIN_EXAGGERATION} from './projection'

export type WorldPoint = [x: number, y: number, z: number]
export type LibraryPoint = {x: number; y: number; z: number}
export type GeoPoint = {lon: number; lat: number; heightM: number}

/** Library-local coordinates are X east, Y north, Z up. World is Y up, km. */
export type TileFrame = {
  scaleK: number
  origin: LibraryPoint
  zoom: number
  exaggeration: number
  baseAltitudeM: number
  position: (p: GeoPoint) => LibraryPoint
  location: (p: LibraryPoint) => GeoPoint
  ground: (p: Omit<GeoPoint, 'heightM'>) => LibraryPoint | null | undefined
}

export type Anchor = {
  point: WorldPoint
  heightM: number | null
  source: 'rendered' | 'fallback-grid' | 'unknown'
  zoom: number | null
}

function validGeo(lon: number, lat: number) {
  return (
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= MAX_MERCATOR_LAT
  )
}

function finitePoint(p: LibraryPoint) {
  return Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
}

const ZERO: LibraryPoint = {x: 0, y: 0, z: 0}

/** Exactly the transform used by the Three.js terrain group. */
export function libraryToWorld(p: LibraryPoint, scaleK: number, origin = ZERO): WorldPoint {
  return [(p.x - origin.x) * scaleK, (p.z - origin.z) * scaleK, -(p.y - origin.y) * scaleK]
}

export function worldToLibrary([x, y, z]: WorldPoint, scaleK: number, origin = ZERO): LibraryPoint {
  return {x: x / scaleK + origin.x, y: -z / scaleK + origin.y, z: y / scaleK + origin.z}
}

/** Translation applied outside the rotated/scaled terrain primitive. */
export function terrainWorldOffset(origin: LibraryPoint, scaleK: number): WorldPoint {
  return libraryToWorld(ZERO, scaleK, origin)
}

/**
 * The active map owns horizontal projection. Fallback ENU-like km is used
 * only when no tile terrain is being rendered. Never mix the two frames.
 * Height arguments/results are true metres; only world Y is exaggerated.
 */
export function createWorldFrame(site: SiteOrigin, tile: TileFrame | null) {
  const validScale =
    !tile ||
    (Number.isFinite(tile.scaleK) &&
      tile.scaleK > 0 &&
      finitePoint(tile.origin) &&
      Number.isFinite(tile.exaggeration) &&
      tile.exaggeration > 0 &&
      Number.isFinite(tile.baseAltitudeM))

  function geoToWorld(lon: number, lat: number, heightM = 0): WorldPoint | null {
    if (!validGeo(lon, lat) || !Number.isFinite(heightM) || !validScale) return null
    if (tile) {
      // The pinned library's antimeridian wrapping is not established by
      // GEO-01. Reject a crossing rather than place an object a world away.
      if (lon === 180 || Math.abs(lon - site.lon) > 180) return null
      try {
        const p = tile.position({lon, lat, heightM})
        return finitePoint(p) ? libraryToWorld(p, tile.scaleK, tile.origin) : null
      } catch {
        return null
      }
    }
    const p = wgs84ToLocalMeters(lon, lat, site)
    return [
      p.eastM * LEGACY_UNITS_PER_METER,
      heightM * LEGACY_UNITS_PER_METER * TERRAIN_EXAGGERATION,
      -p.northM * LEGACY_UNITS_PER_METER,
    ]
  }

  function worldToGeo(point: WorldPoint): GeoPoint | null {
    if (!point.every(Number.isFinite) || !validScale) return null
    if (tile) {
      try {
        const p = tile.location(worldToLibrary(point, tile.scaleK, tile.origin))
        if (!validGeo(p.lon, p.lat) || !Number.isFinite(p.heightM)) return null
        if (p.lon === 180 || Math.abs(p.lon - site.lon) > 180) return null
        return p
      } catch {
        return null
      }
    }
    const p = localMetersToWgs84(
      {
        eastM: point[0] / LEGACY_UNITS_PER_METER,
        northM: -point[2] / LEGACY_UNITS_PER_METER,
      },
      site,
    )
    return {...p, heightM: point[1] / (LEGACY_UNITS_PER_METER * TERRAIN_EXAGGERATION)}
  }

  function sampleGround(
    lon: number | null,
    lat: number | null,
    fallbackHeightM: number | null,
  ): Anchor | null {
    if (lon === null || lat === null) return null
    const horizontal = geoToWorld(lon, lat)
    if (!horizontal) return null
    if (tile) {
      // Ground must come from the same mesh that is visible. An unavailable
      // tile is not permission to substitute a differently projected grid.
      try {
        const p = tile.ground({lon, lat})
        if (!p || !finitePoint(p)) return null
        const heightAboveBaseM = (p.z * tile.scaleK) / (LEGACY_UNITS_PER_METER * tile.exaggeration)
        return {
          point: libraryToWorld(p, tile.scaleK, tile.origin),
          heightM: heightAboveBaseM + tile.baseAltitudeM,
          source: 'rendered',
          zoom: tile.zoom,
        }
      } catch {
        return null
      }
    }
    const known = fallbackHeightM !== null && Number.isFinite(fallbackHeightM)
    const heightM = known ? fallbackHeightM : null
    const point = geoToWorld(lon, lat, heightM ?? 0)
    if (!point) return null
    return {point, heightM, source: known ? 'fallback-grid' : 'unknown', zoom: null}
  }

  return {geoToWorld, worldToGeo, sampleGround}
}
