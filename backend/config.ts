import {z} from 'zod'
import {
  DEFAULT_LANDMARKS_URL,
  DEFAULT_WOODLAND_URL,
  DEFAULT_INFRASTRUCTURE_URL,
  DEFAULT_BUILDINGS_URL,
  DEFAULT_DEM_URL,
  DEFAULT_VECTOR_URL,
  DEFAULT_DEM_ATTRIBUTION,
  DEFAULT_VECTOR_ATTRIBUTION,
  mapConfigSchema,
  publicTileJsonUrl,
} from '../src/shared/mapConfig'

const num = (fallback: number, min: number, max: number) =>
  z.coerce.number().finite().min(min).max(max).default(fallback)
const schema = z.object({
  BEACON_URL: z
    .string()
    .default('https://beacon.meshat.se')
    .refine((v) => !v || /^https?:\/\//.test(v), 'Invalid Beacon URL'),
  BEACON_IATAS: z.string().default('JKG'),
  BEACON_API_KEY: z.string().default(''),
  BEACON_TIMEOUT_MS: num(15000, 1000, 60000).pipe(z.number().int()),
  BEACON_POLL_INTERVAL_MS: num(60000, 15000, 600000).pipe(z.number().int()),
  VECTOR_ENABLED: z
    .string()
    .default('true')
    .transform((v) => !['', '0', 'false', 'no'].includes(v.toLowerCase())),
  MAP_WOODLAND_URL: z.union([z.literal(''), publicTileJsonUrl]).default(DEFAULT_WOODLAND_URL),
  MAP_INFRASTRUCTURE_URL: z
    .union([z.literal(''), publicTileJsonUrl])
    .default(DEFAULT_INFRASTRUCTURE_URL),
  MAP_BUILDINGS_URL: z.union([z.literal(''), publicTileJsonUrl]).default(DEFAULT_BUILDINGS_URL),
  MAP_LANDMARKS_URL: z.union([z.literal(''), publicTileJsonUrl]).default(DEFAULT_LANDMARKS_URL),
  MAP_DEM_URL: publicTileJsonUrl.default(DEFAULT_DEM_URL),
  MAP_VECTOR_URL: publicTileJsonUrl.default(DEFAULT_VECTOR_URL),
  MAP_DEM_ATTRIBUTION: z.string().max(512).default(''),
  MAP_VECTOR_ATTRIBUTION: z.string().max(512).default(''),
  MAP_TERRAIN_EXAGGERATION: num(1, 0.5, 4),
  TERRAIN_ENABLED: z
    .string()
    .default('true')
    .transform((v) => !['', '0', 'false', 'no'].includes(v.toLowerCase()))
    .pipe(z.boolean()),
  PORT: num(3000, 1, 65535).pipe(z.number().int()),
  DATA_DIR: z.string().default('./data'),
  SITE_NAME: z.string().default('MeshDisplay'),
  SITE_LAT: num(57.7826, -85, 85),
  SITE_LON: num(14.1618, -180, 180),
  SITE_RADIUS_KM: num(50, 1, 250),
  RETENTION_DAYS: num(7, 1, 90).pipe(z.number().int()),
  OBSERVER_POSITIONS: z.string().default('{}'),
})
export const config = schema.parse(process.env)
export const mapConfig = mapConfigSchema.parse({
  terrainEnabled: config.TERRAIN_ENABLED,
  vectorEnabled: config.VECTOR_ENABLED,
  landmarksUrl: config.MAP_LANDMARKS_URL || null,
  woodlandUrl: config.MAP_WOODLAND_URL || null,
  infrastructureUrl: config.MAP_INFRASTRUCTURE_URL || null,
  buildingsUrl: config.MAP_BUILDINGS_URL || null,
  demUrl: config.MAP_DEM_URL,
  vectorUrl: config.MAP_VECTOR_URL,
  demAttribution:
    config.MAP_DEM_ATTRIBUTION ||
    (config.MAP_DEM_URL === DEFAULT_DEM_URL ? DEFAULT_DEM_ATTRIBUTION : ''),
  vectorAttribution:
    config.MAP_VECTOR_ATTRIBUTION ||
    (config.MAP_VECTOR_URL === DEFAULT_VECTOR_URL ? DEFAULT_VECTOR_ATTRIBUTION : ''),
  exaggeration: config.MAP_TERRAIN_EXAGGERATION,
})
export const site = {
  name: config.SITE_NAME,
  lat: config.SITE_LAT,
  lon: config.SITE_LON,
  radiusKm: config.SITE_RADIUS_KM,
}
const locations = z
  .record(
    z.string().regex(/^[0-9a-f]{64}$/i),
    z.object({lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180)}),
  )
  .parse(JSON.parse(config.OBSERVER_POSITIONS))
export const observerPositions = new Map(
  Object.entries(locations).map(([k, v]) => [k.toLowerCase(), v]),
)
