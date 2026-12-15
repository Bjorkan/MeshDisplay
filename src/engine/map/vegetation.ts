import {TreesLayer} from 'maplibre-landmarks'

export const WOODLAND = 'woodland'
export const TREE_LAYER = 'woodland-3d'

/** Native Protomaps vector polygons, native Landmarks tree models and scattering. */
export function woodlandLayer() {
  return new TreesLayer({
    id: TREE_LAYER,
    source: WOODLAND,
    sourceLayers: {points: 'pois', polygons: 'landuse', water: 'water'},
    scatter: {forest: 1 / 120, wood: 1 / 120},
    avoidWater: true,
    maxTrees: 120,
    minZoom: 14,
    fullDensityZoom: 16,
    lodDistanceM: 300,
    riseMs: 0,
    wind: {strength: 0},
    season: 'summer',
    snow: false,
  })
}
