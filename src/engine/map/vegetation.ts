import {TreesLayer} from 'maplibre-landmarks'

export const WOODLAND = 'woodland'
export const TREE_LAYER = 'woodland-3d'
export const TREE_BUDGET = 1600

/** Native Protomaps vector polygons, native Landmarks tree models and scattering. */
export function woodlandLayer() {
  return new TreesLayer({
    id: TREE_LAYER,
    source: WOODLAND,
    sourceLayers: {points: 'pois', polygons: 'landuse', water: 'water'},
    scatter: {forest: 1 / 65, wood: 1 / 65},
    weights: {deciduous: 0.18, conifer: 0.72, birch: 0.1},
    density: 0.9,
    thinBeyondM: 500,
    avoidWater: true,
    maxTrees: TREE_BUDGET,
    minZoom: 13,
    fullDensityZoom: 15,
    lodDistanceM: 300,
    farCutoff: false,
    riseMs: 0,
    wind: {strength: 0},
    season: 'summer',
    snow: false,
  })
}
