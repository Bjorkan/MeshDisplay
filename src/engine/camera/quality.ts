/**
 * Quality presets (PR8).
 *
 * One validated mapping from URL state to render cost: pixel ratio and
 * shadow casting. Terrain tile detail stays engine-driven; quality never
 * changes geographic truth, only what the GPU is asked to draw.
 */

export type QualityName = 'low' | 'medium' | 'high'

export function qualityName(value: string): QualityName {
  if (value === 'low' || value === 'high') return value
  return 'medium'
}

/** Canvas device-pixel-ratio range per preset. */
export function qualityDpr(name: QualityName): [number, number] {
  if (name === 'low') return [1, 1]
  if (name === 'high') return [1, 2]
  return [1, 1.5]
}

/** Shadow mapping is the first cost shed on weak hardware. */
export function qualityShadows(name: QualityName): boolean {
  return name !== 'low'
}
