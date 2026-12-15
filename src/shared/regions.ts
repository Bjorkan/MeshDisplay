import {z} from 'zod'
import {offsetKm, wrapLongitudeDelta} from './geo'
import type {Site} from './types'

export const MAX_REGION_CODES = 256
export const iataCodeSchema = z.string().regex(/^[A-Z0-9]{3}$/)
export const regionSchema = z.object({
  iata: iataCodeSchema,
  displayName: z.string().max(160).nullable().optional(),
  lat: z.number().min(-85).max(85).nullable().optional(),
  lon: z.number().min(-180).max(180).nullable().optional(),
})
export type Region = z.infer<typeof regionSchema>
export const regionCatalogSchema = z.object({
  items: z.array(regionSchema).max(MAX_REGION_CODES),
  defaultSelection: z.string(),
  ready: z.boolean(),
})
/** The empty string is the legacy unscoped API. 'all' is explicit, never
 * translated into a literal upstream IATA code. */
export function normalizeIatas(value: unknown): string | undefined {
  const values = Array.isArray(value) ? value : [value]
  if (!values.length || values.some((v) => typeof v !== 'string')) return undefined
  const codes = (values as string[]).flatMap((v) => v.split(',')).map((v) => v.trim().toUpperCase())
  if (codes.length === 1 && (codes[0] === 'ALL' || codes[0] === '*')) return 'all'
  if (
    codes.includes('ALL') ||
    codes.length > MAX_REGION_CODES ||
    !codes.every((v) => iataCodeSchema.safeParse(v).success)
  )
    return undefined
  return [...new Set(codes)].sort().join(',')
}
export function matchesIata(scope: string, code: string) {
  const normalized = code.toUpperCase()
  return (
    iataCodeSchema.safeParse(normalized).success &&
    (scope === 'all' || scope.split(',').includes(normalized))
  )
}
export function regionSite(scope: string, catalog: Region[], fallback: Site): Site {
  const rows = catalog.filter((r) => matchesIata(scope, r.iata))
  const points = rows.filter(
    (r): r is Region & {lat: number; lon: number} => r.lat != null && r.lon != null,
  )
  const name =
    scope === 'all'
      ? 'All regions'
      : rows.length === 1
        ? rows[0].displayName || rows[0].iata
        : scope.split(',').join(' · ')
  if (!points.length) return {...fallback, name}
  const lat = points.reduce((sum, r) => sum + r.lat, 0) / points.length
  const anchor = points[0].lon
  const lon = wrapLongitudeDelta(
    anchor + points.reduce((sum, r) => sum + wrapLongitudeDelta(r.lon - anchor), 0) / points.length,
  )
  const centre = {lat, lon, radiusKm: 0}
  const radiusKm = Math.max(
    100,
    ...points.map((r) => {
      const {eastKm, northKm} = offsetKm(r, centre)
      return Math.hypot(eastKm, northKm) + 100
    }),
  )
  return {name, lat, lon, radiusKm}
}
