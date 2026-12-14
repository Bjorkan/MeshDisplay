import {z} from 'zod'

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
  VECTOR_TILEJSON_URL: z.string().default('https://tiles.openfreemap.org/planet'),
  VECTOR_URL: z.string().default(''),
  VECTOR_ATTRIBUTION: z.string().default(''),
  VECTOR_CACHE_MB: num(500, 16, 4096).pipe(z.number().int()),
  VECTOR_TIMEOUT_MS: num(10000, 1000, 60000).pipe(z.number().int()),
  TERRAIN_ATTRIBUTION: z.string().default(''),
  TERRAIN_ENABLED: z
    .string()
    .default('true')
    .transform((v) => !['', '0', 'false', 'no'].includes(v.toLowerCase()))
    .pipe(z.boolean()),
  TERRAIN_URL: z
    .string()
    .default('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'),
  TERRAIN_CACHE_MB: num(500, 16, 4096).pipe(z.number().int()),
  TERRAIN_TIMEOUT_MS: num(10000, 1000, 60000).pipe(z.number().int()),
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
