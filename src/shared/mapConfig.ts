import {z} from 'zod'
import {qualitySchema} from './quality'
import {validTimeZone} from './appearance'

/** Fixed artistic relief; not a user or deployment setting. */
export const TERRAIN_RELIEF = 2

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
  quality: qualitySchema.default('performance'),
  publicChatEnabled: z.boolean().optional(),
  timeZone: z
    .string()
    .max(80)
    .refine((value) => !value || validTimeZone(value), 'Invalid IANA timezone')
    .optional(),
  terrainEnabled: z.boolean(),
  vectorEnabled: z.boolean(),
  demUrl: publicTileJsonUrl,
  vectorUrl: publicTileJsonUrl,
  demAttribution: z.string().min(1).max(512),
  vectorAttribution: z.string().min(1).max(512),
  exaggeration: z.number().finite().min(0.5).max(4),
})

export type MapConfig = z.infer<typeof mapConfigSchema>
