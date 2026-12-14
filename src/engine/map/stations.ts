import {localPosition, ModuleLayer, originAt, type LayerModule} from 'maplibre-landmarks'
import {type CustomLayerInterface, type Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import {renderedElevation, terrainAnchor, validMapCoordinate} from '../geo/mapElevation'
import type {Snapshot} from '../../shared/types'
import {localFrame} from '../geo/mapFrame'
import {stationModels} from './stationModels'
import {symbolHeight} from './symbolHeight'
import {miniatureForest} from './vegetation'
import type {MapConfig} from '../../shared/mapConfig'

export type StationView = {data: Snapshot; selectedId?: string; traffic: boolean}

/**
 * MapLibre owns the canvas, camera, depth buffer and tile lifecycle.
 * Masts are illustrative symbols (not measured antenna heights).
 */
export function stationLayer(
  site: Snapshot['site'],
  read: () => StationView,
  config: MapConfig,
): CustomLayerInterface {
  const frame = localFrame(site.lon, site.lat)
  const siteOrigin = originAt([site.lon, site.lat])
  const root = new THREE.Group()
  const objects = new THREE.Group()
  const forest = miniatureForest(frame)
  root.add(objects, forest.group)
  const models = stationModels()
  const pulseGeometry = new THREE.SphereGeometry(0.1, 8, 6)
  const selectedMaterial = new THREE.MeshBasicMaterial({color: '#ffffff'})
  const linkMaterials = {
    'direct-advert': new THREE.MeshBasicMaterial({
      color: '#137e99',
      transparent: true,
      opacity: 0.9,
    }),
    inferred: new THREE.MeshBasicMaterial({color: '#c06a24', transparent: true, opacity: 0.9}),
    'neighbor-report': new THREE.MeshBasicMaterial({
      color: '#653b7c',
      transparent: true,
      opacity: 0.65,
    }),
  }
  let map: LibreMap | undefined
  let signature = ''
  let lastSample = -Infinity
  let dirty = true
  let previous: StationView | undefined
  const lastGood = new Map<string, {coordinate: string; height: number}>()
  const invalidate = () => {
    dirty = true
  }
  const updateForest = () => {
    if (map && config.vectorEnabled) forest.update(map, config.terrainEnabled)
  }
  let pulses: {mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; time: number}[] = []
  const dynamicGeometries: THREE.BufferGeometry[] = []

  function clearObjects() {
    objects.clear()
    for (const geometry of dynamicGeometries.splice(0)) geometry.dispose()
    pulses = []
  }

  function synchronize() {
    if (!map) return
    const {data, selectedId, traffic} = read()
    const zoom = map.getZoom()
    const bounds = map.getBounds()
    const size = symbolHeight(zoom, site.lat)
    const anchors = data.nodes.slice(0, 500).flatMap((node) => {
      if (node.lon === null || node.lat === null || !validMapCoordinate(node.lon, node.lat))
        return []
      const coord: [number, number] = [node.lon, node.lat]
      if (!bounds.contains(coord)) return []
      const coordinate = coord.join(',')
      const height = config.terrainEnabled ? renderedElevation(map!, coord) : null
      // The public sampler can return an implicit zero for absent tiles.
      // Keep last good data for the exact same coordinate while coverage changes.
      if (height !== null) {
        lastGood.set(node.id, {coordinate, height})
      }
      const cached = lastGood.get(node.id)
      const anchor = terrainAnchor(
        !config.terrainEnabled ? 0 : cached?.coordinate === coordinate ? cached.height : null,
        config.exaggeration,
      )
      if (!anchor) return []
      return [{node, anchor, coord}]
    })
    const currentIds = new Set(data.nodes.slice(0, 500).map((node) => node.id))
    for (const id of lastGood.keys()) if (!currentIds.has(id)) lastGood.delete(id)
    const next = JSON.stringify([
      Math.round(zoom * 8),
      selectedId,
      traffic,
      anchors.map(({node, anchor, coord}) => [
        node.id,
        node.kind,
        coord,
        anchor.renderedGroundMeters,
      ]),
      traffic
        ? data.links
            .slice(0, 60)
            .map((link) => [link.id, link.from, link.to, link.time, link.confidence])
        : [],
    ])
    if (signature === next) return
    signature = next
    clearObjects()
    const tops = new Map<string, THREE.Vector3>()
    for (const {node, anchor, coord} of anchors) {
      const group = models.mesh(node.kind, node.id === selectedId)
      group.position.copy(frame.point(...coord, anchor.modelBaseMeters))
      const scale = size * frame.scale(...coord)
      group.scale.setScalar(scale)
      objects.add(group)
      tops.set(node.id, group.position.clone().add(new THREE.Vector3(0, scale, 0)))
    }
    map.getContainer().dataset.stationCount = String(anchors.length)
    let linkCount = 0
    map.getContainer().dataset.linkCount = '0'
    if (!traffic) return
    for (const link of data.links.slice(0, 60)) {
      const a = tops.get(link.from)
      const b = tops.get(link.to)
      if (!a || !b || a.equals(b)) continue
      const midpoint = a.clone().lerp(b, 0.5)
      midpoint.y += Math.max(size, a.distanceTo(b) * 0.15)
      const curve = new THREE.QuadraticBezierCurve3(a, midpoint, b)
      const geometry = new THREE.TubeGeometry(curve, 32, size * 0.024, 4, false)
      dynamicGeometries.push(geometry)
      objects.add(new THREE.Mesh(geometry, linkMaterials[link.confidence]))
      linkCount++
      if (
        !matchMedia('(prefers-reduced-motion: reduce)').matches &&
        link.confidence !== 'neighbor-report' &&
        Date.now() - link.time < 3500
      ) {
        const mesh = new THREE.Mesh(pulseGeometry, selectedMaterial)
        mesh.scale.setScalar(size)
        objects.add(mesh)
        pulses.push({mesh, curve, time: link.time})
      }
    }
    map.getContainer().dataset.linkCount = String(linkCount)
  }

  const module: LayerModule = {
    onAdd({map: instance, scene}) {
      map = instance
      scene.add(root)
      map.on('move', invalidate)
      map.on('sourcedata', invalidate)
      map.on('idle', updateForest)
    },
    update() {
      invalidate()
      map?.triggerRepaint()
    },
    place(origin) {
      // Retain the proven site-local metric geometry, but let Landmarks own the
      // camera, current render origin, lighting, renderer state and frame lifecycle.
      root.position.set(...localPosition(origin, [site.lon, site.lat]))
      root.scale.setScalar(siteOrigin.scale / origin.scale)
      const now = performance.now()
      const view = read()
      if (
        previous?.data !== view.data ||
        previous?.selectedId !== view.selectedId ||
        previous?.traffic !== view.traffic
      )
        dirty = true
      previous = view
      if (dirty && now - lastSample >= 100) {
        lastSample = now
        dirty = false
        synchronize()
      }
      root.updateMatrixWorld(true)
      for (const {mesh, curve, time} of pulses) {
        const t = (Date.now() - time) / 3500
        mesh.visible = t >= 0 && t <= 1
        if (mesh.visible) curve.getPoint(t, mesh.position)
      }
    },
    frame() {
      if (pulses.some(({time}) => Date.now() >= time && Date.now() - time <= 3500)) return true
      return dirty ? 100 : false
    },
    onRemove() {
      map?.off('move', invalidate)
      map?.off('sourcedata', invalidate)
      map?.off('idle', updateForest)
      models.dispose()
      forest.dispose()
      lastGood.clear()
      clearObjects()
      for (const resource of [pulseGeometry, selectedMaterial, ...Object.values(linkMaterials)])
        resource.dispose()
      root.removeFromParent()
      map = undefined
    },
  }
  return new ModuleLayer('mesh-stations', module)
}
