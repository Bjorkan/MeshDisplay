import {localPosition, ModuleLayer, type LayerModule} from 'maplibre-landmarks'
import type {Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import {renderedElevation, terrainAnchor, validMapCoordinate} from '../geo/mapElevation'
import type {Snapshot} from '../../shared/types'
import {LINK_WINDOW_MS} from '../../shared/api'
import {localFrame} from '../geo/mapFrame'
import {getStationPlacement, stationPlacementVersion} from './stationPlacement'
import {tipHeightM} from './stationModelCatalogue'
import type {MapConfig} from '../../shared/mapConfig'

export type StationView = {data: Snapshot; selectedId?: string; traffic: boolean}

/** Traffic presentation sizes in world metres. Independent of landmark
 * dimensions: arcs stay readable without tracking any node height. */
const TRAFFIC_TUBE_RADIUS_M = 4
const TRAFFIC_PULSE_RADIUS_M = 8
const TRAFFIC_MIN_LIFT_M = 60
const TRAFFIC_LIFT_FACTOR = 0.2
const TRAFFIC_PULSE_WINDOW_MS = 3500

/**
 * MapLibre owns the canvas, camera, depth buffer and tile lifecycle.
 * Link endpoints come from the shared station placement registry, so arcs
 * attach to the same world anchors the sculptures, labels and markers use.
 * Camera movement or LOD switches never reset packet timestamps.
 */
export function stationLayer(
  site: Snapshot['site'],
  read: () => StationView,
  config: MapConfig,
): ModuleLayer {
  const frame = localFrame(site.lon, site.lat)
  const root = new THREE.Group()
  const objects = new THREE.Group()
  root.add(objects)
  const pulseGeometry = new THREE.SphereGeometry(TRAFFIC_PULSE_RADIUS_M, 8, 6)
  const selectedMaterial = new THREE.MeshBasicMaterial({color: '#ffffff'})
  const linkColors = {
    'direct-advert': '#70e9ff',
    inferred: '#ffd084',
  } as const
  const linkBaseOpacity = 0.9
  let map: LibreMap | undefined
  let signature = ''
  let lastSample = -Infinity
  let dirty = true
  let previous: StationView | undefined
  const lastGood = new Map<string, {coordinate: string; height: number}>()
  const invalidate = () => {
    dirty = true
  }
  let pulses: {mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; time: number}[] = []
  const fades: {mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; time: number}[] = []
  const dynamicGeometries: THREE.BufferGeometry[] = []

  function clearObjects() {
    objects.clear()
    for (const geometry of dynamicGeometries.splice(0)) geometry.dispose()
    for (const fade of fades.splice(0)) fade.material.dispose()
    pulses = []
  }

  function synchronize() {
    if (!map) return
    const {data, selectedId, traffic} = read()
    const bounds = map.getBounds()
    const anchors = data.nodes.slice(0, 500).flatMap((node) => {
      if (node.lon === null || node.lat === null || !validMapCoordinate(node.lon, node.lat))
        return []
      const coord: [number, number] = [node.lon, node.lat]
      if (!bounds.contains(coord)) return []
      // Registry anchors keep traffic on the sculpture even while the model
      // itself is a marker; fall back to a logical anchor when the landmark
      // module has not placed the node yet.
      const placement = getStationPlacement(node.id)
      if (placement) return [{node, anchor: placement.tip}]
      const coordinate = coord.join(',')
      const height = config.terrainEnabled ? renderedElevation(map!, coord) : 0
      if (height !== null) {
        lastGood.set(node.id, {coordinate, height})
      }
      const cached = lastGood.get(node.id)
      const anchor = terrainAnchor(
        !config.terrainEnabled ? 0 : cached?.coordinate === coordinate ? cached.height : null,
        config.exaggeration,
        tipHeightM(null),
      )
      if (!anchor) return []
      return [{node, anchor: frame.point(...coord, anchor.modelBaseMeters)}]
    })
    const currentIds = new Set(data.nodes.slice(0, 500).map((node) => node.id))
    for (const id of lastGood.keys()) if (!currentIds.has(id)) lastGood.delete(id)
    const next = JSON.stringify([
      selectedId,
      traffic,
      stationPlacementVersion(),
      anchors.map(({node, anchor}) => [node.id, node.kind, anchor.toArray()]),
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
    for (const {node, anchor} of anchors) {
      tops.set(node.id, anchor.clone())
    }
    let linkCount = 0
    map.getContainer().dataset.linkCount = '0'
    if (!traffic) return
    for (const link of data.links.slice(0, 60)) {
      const a = tops.get(link.from)
      const b = tops.get(link.to)
      if (!a || !b || a.equals(b)) continue
      // Arches fade out over the link window; a new packet for the same pair
      // restarts its arch at full opacity.
      const fade = Math.max(0, 1 - Math.max(0, Date.now() - link.time) / LINK_WINDOW_MS)
      if (fade <= 0) continue
      const midpoint = a.clone().lerp(b, 0.5)
      midpoint.y += Math.max(TRAFFIC_MIN_LIFT_M, a.distanceTo(b) * TRAFFIC_LIFT_FACTOR)
      const curve = new THREE.QuadraticBezierCurve3(a, midpoint, b)
      const geometry = new THREE.TubeGeometry(curve, 32, TRAFFIC_TUBE_RADIUS_M, 4, false)
      dynamicGeometries.push(geometry)
      const material = new THREE.MeshBasicMaterial({
        color: linkColors[link.confidence],
        transparent: true,
        opacity: linkBaseOpacity * fade,
      })
      const mesh = new THREE.Mesh(geometry, material)
      objects.add(mesh)
      fades.push({mesh, material, time: link.time})
      linkCount++
      if (
        !matchMedia('(prefers-reduced-motion: reduce)').matches &&
        Date.now() - link.time < TRAFFIC_PULSE_WINDOW_MS
      ) {
        const mesh = new THREE.Mesh(pulseGeometry, selectedMaterial)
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
    },
    update() {
      invalidate()
      map?.triggerRepaint()
    },
    place(origin) {
      // Retain the proven site-local metric geometry, but let Landmarks own the
      // camera, current render origin, lighting, renderer state and frame lifecycle.
      root.position.set(...localPosition(origin, [site.lon, site.lat]))
      root.scale.setScalar(frame.origin.scale / origin.scale)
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
        const t = (Date.now() - time) / TRAFFIC_PULSE_WINDOW_MS
        mesh.visible = t >= 0 && t <= 1
        if (mesh.visible) curve.getPoint(t, mesh.position)
      }
      for (const fade of fades) {
        const opacity =
          linkBaseOpacity * Math.max(0, 1 - Math.max(0, Date.now() - fade.time) / LINK_WINDOW_MS)
        fade.material.opacity = opacity
        fade.mesh.visible = opacity > 0.01
      }
    },
    frame() {
      if (
        pulses.some(({time}) => Date.now() >= time && Date.now() - time <= TRAFFIC_PULSE_WINDOW_MS)
      )
        return true
      if (fades.length > 0) return true
      return dirty ? 100 : false
    },
    onRemove() {
      map?.off('move', invalidate)
      map?.off('sourcedata', invalidate)
      lastGood.clear()
      clearObjects()
      for (const resource of [pulseGeometry, selectedMaterial]) resource.dispose()
      root.removeFromParent()
      map = undefined
    },
  }
  return new ModuleLayer('mesh-stations', module)
}
