import {renderedElevation} from '../geo/mapElevation'
import type {Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import type {localFrame} from '../geo/mapFrame'
import {insideArea, treeCandidates} from './vegetationGrid'
import {VECTOR} from './style'

const LIMIT = 120

/** Near-view miniature forest sampled from actual mapped woodland polygons. */
export function miniatureForest(frame: ReturnType<typeof localFrame>) {
  const group = new THREE.Group()
  const trunkGeometry = new THREE.BoxGeometry(0.1, 0.3, 0.1)
  const tiers = [
    new THREE.BoxGeometry(0.48, 0.24, 0.48).translate(0, 0.29, 0),
    new THREE.BoxGeometry(0.34, 0.24, 0.34).translate(0, 0.53, 0),
    new THREE.BoxGeometry(0.2, 0.23, 0.2).translate(0, 0.765, 0),
  ]
  const crownGeometry = mergeGeometries(tiers)
  for (const tier of tiers) tier.dispose()
  const trunkMaterial = new THREE.MeshStandardMaterial({color: '#84684c', flatShading: true})
  const crownMaterial = new THREE.MeshStandardMaterial({color: '#ffffff', flatShading: true})
  const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, LIMIT)
  const crowns = new THREE.InstancedMesh(crownGeometry, crownMaterial, LIMIT)
  trunks.count = 0
  crowns.count = 0
  group.add(trunks, crowns)
  let signature = ''
  const dummy = new THREE.Object3D()
  const palette = ['#345c39', '#466b40', '#527b48'].map((color) => new THREE.Color(color))

  function update(map: LibreMap, terrainEnabled: boolean) {
    const center = map.getCenter()
    const trees = []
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
      for (const tree of treeCandidates(center.lng, center.lat, map.getZoom())) {
        const {lon, lat, height, variant} = tree
        if (
          !bounds.contains([lon, lat]) ||
          !forest.some((area) => insideArea(lon, lat, area)) ||
          excluded.some((area) => insideArea(lon, lat, area))
        )
          continue
        const ground = terrainEnabled ? renderedElevation(map, [lon, lat]) : 0
        if (ground === null) continue
        trees.push({lon, lat, height, variant, ground})
        if (trees.length >= LIMIT) break
      }
    }
    const next = JSON.stringify(trees)
    if (next === signature) return
    signature = next
    trunks.count = trees.length
    crowns.count = trees.length
    for (const [i, tree] of trees.entries()) {
      const position = frame.point(tree.lon, tree.lat, tree.ground)
      const scale = tree.height * frame.scale(tree.lon, tree.lat)
      dummy.scale.setScalar(scale)
      dummy.position.copy(position)
      dummy.position.y += scale * 0.15
      dummy.updateMatrix()
      trunks.setMatrixAt(i, dummy.matrix)
      dummy.position.copy(position)
      dummy.updateMatrix()
      crowns.setMatrixAt(i, dummy.matrix)
      crowns.setColorAt(i, palette[tree.variant]!)
    }
    trunks.instanceMatrix.needsUpdate = true
    crowns.instanceMatrix.needsUpdate = true
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true
    trunks.computeBoundingSphere()
    crowns.computeBoundingSphere()
    map.getContainer().dataset.treeCount = String(trees.length)
    map.triggerRepaint()
  }

  return {
    group,
    update,
    dispose() {
      trunks.dispose()
      crowns.dispose()
      trunkGeometry.dispose()
      crownGeometry.dispose()
      trunkMaterial.dispose()
      crownMaterial.dispose()
    },
  }
}
