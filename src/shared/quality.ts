import {z} from 'zod'

export const qualitySchema = z.enum(['performance', 'balanced', 'quality'])
export type Quality = z.infer<typeof qualitySchema>

export const qualityProfiles = {
  performance: {
    pixelRatio: 1,
    antialias: false,
    trees: 0,
    roofs: 0,
    water: 0,
    infrastructure: false,
    landmarks: false,
    occlusion: false,
    weather: false,
    hillshade: false,
    buildingZoom: 24,
    terrainByDefault: true,
    terrainDrapeSize: 512,
    maxPitch: 40,
    demMaxZoom: 13,
    vectorMaxZoom: 14,
    tileLod: [2, 1.5],
    diagnosticsMs: 2000,
  },
  balanced: {
    pixelRatio: 1.25,
    antialias: false,
    trees: 600,
    roofs: 0,
    water: 15000,
    infrastructure: false,
    landmarks: true,
    occlusion: false,
    weather: true,
    hillshade: true,
    buildingZoom: 14,
    terrainByDefault: true,
    terrainDrapeSize: 1024,
    maxPitch: 55,
    demMaxZoom: 15,
    vectorMaxZoom: undefined,
    tileLod: [3, 2],
    diagnosticsMs: 1000,
  },
  quality: {
    pixelRatio: 2,
    antialias: true,
    trees: 1600,
    roofs: 500,
    water: 50000,
    infrastructure: true,
    landmarks: true,
    occlusion: true,
    weather: true,
    hillshade: true,
    buildingZoom: 13,
    terrainByDefault: true,
    terrainDrapeSize: undefined,
    maxPitch: 75,
    demMaxZoom: undefined,
    vectorMaxZoom: undefined,
    tileLod: undefined,
    diagnosticsMs: 500,
  },
} as const

/** A server-disabled DEM is never re-enabled by a browser preference. */
export function effectiveTerrain(
  serverEnabled: boolean,
  quality: Quality,
  override?: boolean,
): boolean {
  return serverEnabled && (override ?? qualityProfiles[quality].terrainByDefault)
}
