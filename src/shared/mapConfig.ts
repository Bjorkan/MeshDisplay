import {z} from 'zod'

export const DEFAULT_LANDMARKS_URL = 'https://open-landmarks.benmaps.fr'
export const DEFAULT_WOODLAND_URL = 'https://tiles.jasontally.com/basemap.pmtiles'
export const DEFAULT_INFRASTRUCTURE_URL =
  'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/base.pmtiles'
export const DEFAULT_BUILDINGS_URL =
  'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/buildings.pmtiles'
export const DEFAULT_DEM_URL = 'https://tiles.mapterhorn.com/tilejson.json'
export const DEFAULT_VECTOR_URL = 'https://tiles.openfreemap.org/planet'
export const DEFAULT_DEM_ATTRIBUTION =
  '<a href="https://mapterhorn.com/attribution">Mapterhorn elevation</a>'
export const DEFAULT_VECTOR_ATTRIBUTION =
  '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>'

/** These endpoints are public browser configuration, never credentials. */
export const publicTileJsonUrl = z.string().refine((value) => {
  try {
    const url = new URL(value)
    return (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}, 'Use a browser-accessible HTTP(S) TileJSON URL without credentials or query parameters')

export const mapConfigSchema = z.object({
  terrainEnabled: z.boolean(),
  vectorEnabled: z.boolean(),
  landmarksUrl: publicTileJsonUrl.nullable().default(DEFAULT_LANDMARKS_URL),
  woodlandUrl: publicTileJsonUrl.nullable().default(null),
  infrastructureUrl: publicTileJsonUrl.nullable().default(null),
  buildingsUrl: publicTileJsonUrl.nullable().optional(),
  demUrl: publicTileJsonUrl,
  vectorUrl: publicTileJsonUrl,
  demAttribution: z.string().min(1).max(512),
  vectorAttribution: z.string().min(1).max(512),
  exaggeration: z.number().finite().min(0.5).max(4),
})

export type MapConfig = z.infer<typeof mapConfigSchema>
