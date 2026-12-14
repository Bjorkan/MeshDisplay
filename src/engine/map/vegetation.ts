import {TreesLayer, type TreeModel, type TreeParts} from 'maplibre-landmarks'
import type {GeoJSONSource, Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {renderedElevation} from '../geo/mapElevation'
import {insideArea, treeCandidates, treeFeatureId} from './vegetationGrid'
import {VECTOR} from './style'

const SOURCE = 'woodland-points'
const SOURCE_LAYER = 'woodland-point-feed'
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

/**
 * OpenMapTiles uses class=wood; Landmarks expects kind=tree/wood.
 * Feed only valid illustrative points for now: the upstream scatterer lacks
 * building exclusion and a distinction between missing DEM and zero metres.
 * The library owns all instancing, shaders, LOD, lighting and mesh lifecycle.
 */
export function addWoodland(map: LibreMap, terrainEnabled: boolean): () => void {
  // Native style restoration may retain GeoJSON layers but drop custom layers.
  if (map.getLayer(SOURCE_LAYER)) map.removeLayer(SOURCE_LAYER)
  if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  map.addSource(SOURCE, {
    type: 'geojson',
    data: {type: 'FeatureCollection', features: []},
  })
  map.addLayer({
    id: SOURCE_LAYER,
    type: 'circle',
    source: SOURCE,
    minzoom: 14,
    paint: {'circle-opacity': 0, 'circle-radius': 1},
  })
  const trees = new TreesLayer({
    id: TREE_LAYER,
    source: SOURCE,
    sourceLayers: {points: '', polygons: '', water: ''},
    scatter: false,
    models: [spruce],
    weights: {[spruce.id]: 1},
    density: 1,
    maxTrees: LIMIT,
    minZoom: 14,
    lodDistanceM: 300,
    riseMs: 0,
    wind: {strength: 0},
    season: 'summer',
    snow: false,
  })
  map.addLayer(trees)
  let signature = ''
  const update = () => {
    const center = map.getCenter()
    const points = []
    if (map.getZoom() >= 14 && map.getSource(VECTOR) && map.isSourceLoaded(VECTOR)) {
      const areas = (sourceLayer: string) =>
        map
          .querySourceFeatures(VECTOR, {sourceLayer})
          .map((feature) => feature.geometry)
          .filter((geometry) => geometry.type === 'Polygon' || geometry.type === 'MultiPolygon')
      const forest = map
        .querySourceFeatures(VECTOR, {
          sourceLayer: 'landcover',
          filter: ['==', ['get', 'class'], 'wood'],
        })
        .map((feature) => feature.geometry)
        .filter((geometry) => geometry.type === 'Polygon' || geometry.type === 'MultiPolygon')
      const excluded = [...areas('water'), ...areas('building')]
      const bounds = map.getBounds()
      for (const {lon, lat} of treeCandidates(center.lng, center.lat, map.getZoom())) {
        if (
          !bounds.contains([lon, lat]) ||
          !forest.some((area) => insideArea(lon, lat, area)) ||
          excluded.some((area) => insideArea(lon, lat, area)) ||
          (terrainEnabled && renderedElevation(map, [lon, lat]) === null)
        )
          continue
        points.push({
          type: 'Feature' as const,
          id: treeFeatureId(lon, lat),
          geometry: {type: 'Point' as const, coordinates: [lon, lat]},
          properties: {kind: 'tree'},
        })
      }
    }
    const next = JSON.stringify(points)
    if (signature === next) return
    signature = next
    map.getSource<GeoJSONSource>(SOURCE)?.setData({type: 'FeatureCollection', features: points})
  }
  const stats = () => {
    map.getContainer().dataset.treeCount = String(trees.getStats().drawn)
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
