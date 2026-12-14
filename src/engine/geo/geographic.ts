/**
 * Geographic contract for the M2 tile world (PR1).
 *
 * One authoritative place for WGS84 <-> local meters, tile-zoom selection
 * and height semantics. The rendering itself lives in `three-map-terrain`
 * (`GeographicWorld.tsx`); this module has no three.js dependency so the
 * math stays unit-testable and reusable on backend-adjacent code paths.
 *
 * Units: metres everywhere. The legacy R3F scene historically used
 * 1 unit = 1 km; conversion helpers bridge the migration without letting
 * kilometre units leak into new geographic code.
 *
 * Vertical exaggeration is visual-only and never part of a sampled height.
 * `sampledHeightM` is always true metres above the reference ellipsoid
 * approximation used by the Terrarium provider; multiply by an exaggeration
 * factor only at render transform time.
 */

export const EARTH_CIRCUMFERENCE_M = 40075016.686
export const METERS_PER_DEGREE_LAT = 111319.49079327357
export const MAX_MERCATOR_LAT = 85.05112877980659
/** Legacy scene units: 1 unit = 1 km (X east, Z south, Y up). */
export const LEGACY_UNITS_PER_METER = 0.001

export type SiteOrigin = {
  lat: number
  lon: number
  radiusKm: number
}

export type LocalMeters = {
  eastM: number
  northM: number
}

export type LatLon = {
  lat: number
  lon: number
}

/** Clamp to the Web Mercator domain; projection is singular at the poles. */
export function clampLat(lat: number): number {
  if (!Number.isFinite(lat)) return 0
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat))
}

/** Wrap longitude to [-180, 180). */
export function wrapLon(lon: number): number {
  if (!Number.isFinite(lon)) return 0
  return ((((lon + 540) % 360) + 360) % 360) - 180
}

/** Wrap a longitude delta to [-180, 180) degrees. */
export function wrapLongitudeDelta(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0
  return ((((degrees + 540) % 360) + 360) % 360) - 180
}

function cosOriginLat(origin: SiteOrigin): number {
  return Math.cos((clampLat(origin.lat) * Math.PI) / 180)
}

/**
 * WGS84 -> local ENU-like metres around a site origin. East positive,
 * north positive. Uses an equirectangular approximation with the origin
 * latitude as reference: accurate for the configured site radii (<= 250 km)
 * and stable for near-field camera work. Regional rendering projection
 * (Web Mercator inside the tile engine) is handled by the engine adapter;
 * this transform is the shared logic/HUD contract, not the GPU projection.
 */
export function wgs84ToLocalMeters(lon: number, lat: number, origin: SiteOrigin): LocalMeters {
  const dLon = wrapLongitudeDelta(lon - origin.lon)
  const dLat = clampLat(lat) - clampLat(origin.lat)
  const metersPerDegreeLon = METERS_PER_DEGREE_LAT * cosOriginLat(origin)
  return {
    eastM: dLon * metersPerDegreeLon,
    northM: dLat * METERS_PER_DEGREE_LAT,
  }
}

/** Inverse of {@link wgs84ToLocalMeters}. */
export function localMetersToWgs84(m: LocalMeters, origin: SiteOrigin): LatLon {
  const metersPerDegreeLon = METERS_PER_DEGREE_LAT * cosOriginLat(origin)
  const lon = wrapLon(origin.lon + m.eastM / metersPerDegreeLon)
  const lat = clampLat(origin.lat + m.northM / METERS_PER_DEGREE_LAT)
  return {lat, lon}
}

/** Geodetic display distance (haversine), never derived from exaggerated Y. */
export function haversineDistanceM(a: LatLon, b: LatLon): number {
  const r = 6371000
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLon = (wrapLongitudeDelta(b.lon - a.lon) * Math.PI) / 180
  const s1 = Math.sin(dLat / 2)
  const s2 = Math.sin(dLon / 2)
  const h =
    s1 * s1 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * s2 * s2
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))))
}

/** Width of one Web Mercator tile in metres (matches three-map-terrain Utils.tileWidth). */
export function tileWidthMeters(lat: number, zoom: number): number {
  return (EARTH_CIRCUMFERENCE_M * Math.cos((clampLat(lat) * Math.PI) / 180)) / 2 ** zoom
}

/**
 * Shallowest vector-source zoom the product may request. The library
 * (`three-map-terrain` `SourceTiles.covering`, `TileFeatureSource`) refuses
 * source tiles more than two levels deeper than the terrain tile, so a
 * source default of 14 silently yields zero features at regional zooms
 * (e.g. map zoom 11 at 8 km radius). This floor covers the whole supported
 * envelope (`isValidOrigin`: radius ≤ 250 km, |lat| ≤ 85.05°):
 * `zoomForSiteRadius(250, ±85.05°, 3, 15) = 4`. Pass it as each vector
 * layer's source `minZoom` so the source always serves the terrain's own
 * zoom 1:1, provided the source serves zoom 4..14 (fixture and provider
 * hookup verified in PR #2/#3 and the QA-01b region scenario).
 */
export const VECTOR_SOURCE_MIN_ZOOM = 4

/**
 * Highest zoom where `nTiles` tiles still cover the site diameter with a
 * margin factor. Regional sites get fewer, larger tiles; the engine loads
 * detail children on demand. Returns an integer zoom in [0, maxZoom].
 */
export function zoomForSiteRadius(
  radiusKm: number,
  lat: number,
  nTiles = 3,
  maxZoom = 15,
  margin = 1.25,
): number {
  const diameterM = Math.max(1000, radiusKm * 2 * 1000 * margin)
  for (let z = maxZoom; z >= 0; z--) {
    if (tileWidthMeters(lat, z) * nTiles >= diameterM) return z
  }
  return 0
}

/** True metres -> legacy scene units (1 unit = 1 km). */
export function metersToLegacyUnits(m: number): number {
  return m * LEGACY_UNITS_PER_METER
}

/** Legacy scene units -> metres. */
export function legacyUnitsToMeters(u: number): number {
  return u / LEGACY_UNITS_PER_METER
}

/** Apply visual-only vertical exaggeration at render time. */
export function exaggerateHeightM(heightM: number, exaggeration: number): number {
  return heightM * exaggeration
}

export type GroundSampleSource = 'rendered' | 'fallback-grid' | 'unknown'

export type GroundSample = {
  /** True metres, or null when height is unknown. Never exaggerated. */
  heightM: number | null
  zoom: number | null
  source: GroundSampleSource
}

export function unknownGround(): GroundSample {
  return {heightM: null, zoom: null, source: 'unknown'}
}

/** Validate a site origin before it enters the tile engine. */
export function isValidOrigin(site: {lat: number; lon: number; radiusKm: number}): boolean {
  return (
    Number.isFinite(site.lat) &&
    Number.isFinite(site.lon) &&
    Number.isFinite(site.radiusKm) &&
    Math.abs(site.lat) <= MAX_MERCATOR_LAT &&
    Math.abs(site.lon) <= 180 &&
    site.radiusKm >= 1 &&
    site.radiusKm <= 250
  )
}
