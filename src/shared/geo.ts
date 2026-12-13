/**
 * Shared geospatial helpers used by both the backend (site filtering) and
 * the browser scene (node placement).
 *
 * Current model: a flat equirectangular approximation around the configured
 * site centre, in kilometres. Longitude degrees are scaled by
 * cos(site latitude) and the antimeridian is wrapped so offsets stay small.
 * Heights are not modelled yet: every node sits on the local ground plane.
 *
 * This is a deliberate prototype approximation, NOT a terrain renderer.
 * M2 replaces it with real elevation tiles, Web Mercator addressing and a
 * floating origin (see docs/ROADMAP.md sections 7.1 and 13). Callers must
 * never present these offsets as measured physical distances.
 * The API (kilometres east/north of a WGS84 site centre) is kept stable so
 * the M2 projection can drop in behind it.
 */

/** Kilometres per degree of latitude on the equirectangular approximation. */
export const KM_PER_DEGREE = 111.32

export type SiteLike = {
  lat: number
  lon: number
  radiusKm: number
}

export type LatLon = {
  lat: number | null
  lon: number | null
}

/** Wrap a longitude difference to [-180, 180) degrees. */
export function wrapLongitudeDelta(degrees: number): number {
  return ((((degrees + 540) % 360) + 360) % 360) - 180
}

/**
 * Offset of a WGS84 position from a site centre, in kilometres.
 * East is positive x, north is positive y. Nodes without coordinates fall
 * back to the site centre so they never scatter across the scene.
 */
export function offsetKm(node: LatLon, site: SiteLike): {eastKm: number; northKm: number} {
  const dLon = wrapLongitudeDelta((node.lon ?? site.lon) - site.lon)
  return {
    eastKm: dLon * KM_PER_DEGREE * Math.cos((site.lat * Math.PI) / 180),
    northKm: ((node.lat ?? site.lat) - site.lat) * KM_PER_DEGREE,
  }
}

/** True when a node has coordinates inside the site radius. Unknown or zero-detail positions never match. */
export function withinRadius(node: LatLon, site: SiteLike): boolean {
  if (node.lat === null || node.lon === null) return false
  const {eastKm, northKm} = offsetKm(node, site)
  return Math.hypot(eastKm, northKm) <= site.radiusKm
}

/** Web-Mercator latitude clamp: the projection is singular at the poles. */
export const MAX_MERCATOR_LAT = 85.05112877980659

export type Tile = {z: number; x: number; y: number}

/** Slippy-map tile containing a WGS84 position (OSM/XYZ scheme). */
export function lonLatToTile(lon: number, lat: number, z: number): Tile {
  const n = 2 ** z
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat))
  const x = Math.min(n - 1, Math.max(0, Math.floor(((lon + 180) / 360) * n)))
  const latRad = (clampedLat * Math.PI) / 180
  const y = Math.min(
    n - 1,
    Math.max(
      0,
      Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n),
    ),
  )
  return {z, x, y}
}

export type Bounds = {minLon: number; minLat: number; maxLon: number; maxLat: number}

/** WGS84 bounds of a slippy-map tile. */
export function tileToBounds(t: Tile): Bounds {
  const n = 2 ** t.z
  const minLon = (t.x / n) * 360 - 180
  const maxLon = ((t.x + 1) / n) * 360 - 180
  const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI
  return {minLon, minLat: latOf(t.y + 1), maxLon, maxLat: latOf(t.y)}
}

/** Highest zoom at which a bounding box fits inside maxTiles per axis. */
export function zoomForBounds(b: Bounds, maxZoom: number, maxTiles = 2): number {
  for (let z = maxZoom; z >= 0; z--) {
    const sw = lonLatToTile(b.minLon, b.minLat, z)
    const ne = lonLatToTile(b.maxLon, b.maxLat, z)
    if (ne.x - sw.x + 1 <= maxTiles && sw.y - ne.y + 1 <= maxTiles) return z
  }
  return 0
}
