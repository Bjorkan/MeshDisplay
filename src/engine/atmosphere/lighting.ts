/**
 * Art-directed lighting presets (PR5).
 *
 * One source of truth for sky, fog, sun and hemisphere values so the same
 * named look applies to terrain, buildings, roads, water, vegetation and
 * stations. Start values are sRGB hex calibrated for ACES tone mapping;
 * tune against the R1 (day) and R2/R5 (dusk) references, never per-object.
 *
 * `live` computes the sun direction from site position and time elsewhere;
 * these presets are the fixed QA looks plus its day/dusk endpoints.
 */

export type SkyPresetName = 'day' | 'dusk' | 'night'

export type LightingPreset = {
  /** Dome zenith / horizon. */
  skyZenith: string
  skyHorizon: string
  /** Fog color; fog is matched to the horizon so distance melts, not clips. */
  fog: string
  /** Legacy-unit sun offset from the site centre (directional light). */
  sunPosition: [number, number, number]
  sunColor: string
  sunIntensity: number
  hemiSky: string
  hemiGround: string
  hemiIntensity: number
  exposure: number
}

export const LIGHTING_PRESETS: Record<SkyPresetName, LightingPreset> = {
  day: {
    skyZenith: '#acc1d9',
    skyHorizon: '#d3dfe4',
    fog: '#c3d2da',
    sunPosition: [30, 60, 15],
    sunColor: '#fff4e0',
    sunIntensity: 2.4,
    hemiSky: '#bcd0e4',
    hemiGround: '#3a4a3f',
    hemiIntensity: 0.9,
    exposure: 1.0,
  },
  dusk: {
    skyZenith: '#aa9295',
    skyHorizon: '#d6855d',
    fog: '#c99a7e',
    sunPosition: [-42, 11, 26],
    sunColor: '#ffb37a',
    sunIntensity: 2.1,
    hemiSky: '#caa08e',
    hemiGround: '#2a2f28',
    hemiIntensity: 0.7,
    exposure: 1.05,
  },
  night: {
    skyZenith: '#0b1524',
    skyHorizon: '#1d2f42',
    fog: '#101e2b',
    sunPosition: [20, 38, -14],
    sunColor: '#9db8dd',
    sunIntensity: 0.7,
    hemiSky: '#33465e',
    hemiGround: '#1c2420',
    hemiIntensity: 0.5,
    exposure: 0.9,
  },
}

export function lightingPreset(name: string): LightingPreset {
  if (name === 'dusk' || name === 'night') return LIGHTING_PRESETS[name]
  return LIGHTING_PRESETS.day
}

/** Short shadow frustum around the site centre: crisp near detail, cheap far field. */
export const SHADOW_BOUNDS_KM = 9
export const SHADOW_MAP_SIZE = 2048
