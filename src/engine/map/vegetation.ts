import {TreesLayer} from 'maplibre-landmarks'

export const WOODLAND = 'woodland'
export const TREE_LAYER = 'woodland-3d'
export const TREE_BUDGET = 2000

/** Native Protomaps vector polygons, native Landmarks tree models and scattering. */
export function woodlandLayer(maxTrees = TREE_BUDGET) {
  return new TreesLayer({
    id: TREE_LAYER,
    source: WOODLAND,
    sourceLayers: {points: 'pois', polygons: 'landuse', water: 'water'},
    scatter: {forest: 1 / 500, wood: 1 / 500},
    weights: {deciduous: 0.18, conifer: 0.72, birch: 0.1},
    density: 0.6,
    thinBeyondM: 600,
    avoidWater: true,
    maxTrees,
    minZoom: 14,
    fullDensityZoom: 16,
    lodDistanceM: 300,
    farCutoff: true,
    riseMs: 400,
    wind: {strength: 0},
    season: 'summer',
    snow: false,
  })
}
