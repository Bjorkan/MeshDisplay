import {TreesLayer, type TreeModel, type TreeParts} from 'maplibre-landmarks'
import type {GeoJSONSource, Map as LibreMap, MapGeoJSONFeature} from 'maplibre-gl'
import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {VECTOR} from './style'

const SOURCE = 'woodland-polygons'
const SOURCE_LAYER = 'woodland-polygon-feed'
export const TREE_LAYER = 'woodland-3d'
const LIMIT = 120

function voxelTree(seed: number): TreeParts {
  const height = 11 + (Math.abs(seed) % 4)
  const trunk = new THREE.BoxGeometry(0.1, 0.3, 0.1).translate(0, 0.15, 0)
  const tiers = [
    new THREE.BoxGeometry(0.48, 0.24, 0.48).translate(0, 0.29, 0),
    new THREE.BoxGeometry(0.34, 0.24, 0.34).translate(0, 0.53, 0),
    new THREE.BoxGeometry(0.2, 0.23, 0.2).translate(0, 0.765, 0),
  ]
  const foliage = mergeGeometries(tiers)
  for (const tier of tiers) tier.dispose()
  trunk.scale(height, height, height)
  foliage.scale(height, height, height)
  return {trunk, foliage}
}

const spruce: TreeModel = {
  id: 'voxel-conifer',
  leafCycle: 'evergreen',
  variants: 3,
  build: voxelTree,
  impostor: () => voxelTree(0),
}

/** Schema translation only. Landmarks scatters trees inside these source polygons. */
export function woodlandPolygons(features: Pick<MapGeoJSONFeature, 'geometry' | 'properties'>[]) {
  return {
    type: 'FeatureCollection' as const,
    features: features.flatMap(({geometry, properties}) => {
      if (
        properties.class !== 'wood' ||
        (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')
      )
        return []
      return [{type: 'Feature' as const, geometry, properties: {kind: 'wood'}}]
    }),
  }
}

/** All forest placement, density, LOD and elevation sampling belong to TreesLayer. */
export function addWoodland(map: LibreMap): () => void {
  if (map.getLayer(SOURCE_LAYER)) map.removeLayer(SOURCE_LAYER)
  if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  map.addSource(SOURCE, {
    type: 'geojson',
    maxzoom: 14,
    buffer: 0,
    data: woodlandPolygons([]),
  })
  map.addLayer({
    id: SOURCE_LAYER,
    type: 'fill',
    source: SOURCE,
    minzoom: 14,
    paint: {'fill-opacity': 0},
  })
  const trees = new TreesLayer({
    id: TREE_LAYER,
    source: SOURCE,
    sourceLayers: {points: '', polygons: '', water: ''},
    scatter: {wood: 1 / 120},
    models: [spruce],
    weights: {[spruce.id]: 1},
    density: 1,
    maxTrees: LIMIT,
    minZoom: 14,
    fullDensityZoom: 16,
    lodDistanceM: 300,
    riseMs: 0,
    wind: {strength: 0},
    season: 'summer',
    snow: false,
  })
  map.addLayer(trees)
  let signature = ''
  const update = () => {
    const features =
      map.getZoom() >= 14 && map.getSource(VECTOR)
        ? map.querySourceFeatures(VECTOR, {
            sourceLayer: 'landcover',
            filter: ['==', ['get', 'class'], 'wood'],
          })
        : []
    const polygons = woodlandPolygons(features)
    const next = JSON.stringify(polygons)
    if (signature === next) return
    signature = next
    map.getSource<GeoJSONSource>(SOURCE)?.setData(polygons)
  }
  const stats = () => {
    const {drawn, scattered} = trees.getStats()
    map.getContainer().dataset.treeCount = String(drawn)
    map.getContainer().dataset.treeScattered = String(scattered)
  }
  map.on('idle', update)
  map.on('render', stats)
  update()
  return () => {
    map.off('idle', update)
    map.off('render', stats)
    if (map.getLayer(TREE_LAYER)) map.removeLayer(TREE_LAYER)
    else trees.onRemove(map)
    if (map.getLayer(SOURCE_LAYER)) map.removeLayer(SOURCE_LAYER)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  }
}
