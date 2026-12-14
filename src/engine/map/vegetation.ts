import type {Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import type {localFrame} from '../geo/mapFrame'
import {insideArea, treeCandidates} from './vegetationGrid'
import {VECTOR} from './style'

const LIMIT = 120

/** Near-view miniature forest sampled from actual mapped woodland polygons. */
export function miniatureForest(frame: ReturnType<typeof localFrame>) {
  const group = new THREE.Group()
  const trunkGeometry = new THREE.CylinderGeometry(0.07, 0.09, 0.3, 5)
  const crownGeometry = new THREE.ConeGeometry(0.23, 0.85, 5)
  const trunkMaterial = new THREE.MeshStandardMaterial({color: '#84684c', flatShading: true})
  const crownMaterial = new THREE.MeshStandardMaterial({color: '#345c39', flatShading: true})
  const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, LIMIT)
  const crowns = new THREE.InstancedMesh(crownGeometry, crownMaterial, LIMIT)
  trunks.count = 0
  crowns.count = 0
  group.add(trunks, crowns)
  let signature = ''
  const dummy = new THREE.Object3D()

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
      for (const tree of treeCandidates(center.lng, center.lat)) {
        const {lon, lat, height} = tree
        if (
          !bounds.contains([lon, lat]) ||
          !forest.some((area) => insideArea(lon, lat, area)) ||
          excluded.some((area) => insideArea(lon, lat, area))
        )
          continue
        const ground = terrainEnabled ? map.queryTerrainElevation([lon, lat]) : 0
        if (ground == null || !Number.isFinite(ground) || (terrainEnabled && ground === 0))
          continue
        trees.push({lon, lat, height, ground})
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
      dummy.position.y = position.y + scale * 0.575
      dummy.updateMatrix()
      crowns.setMatrixAt(i, dummy.matrix)
    }
    trunks.instanceMatrix.needsUpdate = true
    crowns.instanceMatrix.needsUpdate = true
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
