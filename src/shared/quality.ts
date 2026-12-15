import {z} from 'zod'

export const qualitySchema = z.enum(['performance', 'balanced', 'quality'])
export type Quality = z.infer<typeof qualitySchema>

/** A server-disabled DEM is never re-enabled by a browser preference. */
export function effectiveTerrain(
  serverEnabled: boolean,
  quality: Quality,
  override?: boolean,
): boolean {
  return serverEnabled && (override ?? qualitySchema.options.includes(quality))
}
