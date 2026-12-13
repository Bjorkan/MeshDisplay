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

/** Wrap a longitude difference to (-180, 180] degrees. */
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
