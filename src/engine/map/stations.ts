import {MercatorCoordinate, type CustomLayerInterface, type Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import {terrainAnchor, validMapCoordinate} from '../geo/mapElevation'
import type {Snapshot} from '../../shared/types'
import {DEM, EXAGGERATION} from './style'

/** Shared Mercator frame, in local metre-scale units, with Y pointing up. */
export function localFrame(lon: number, lat: number) {
  const origin = MercatorCoordinate.fromLngLat([lon, lat])
  const unit = origin.meterInMercatorCoordinateUnits()
  const transform = new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y, 0)
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    .scale(new THREE.Vector3(unit, unit, unit))
  return {
    transform,
    point(lng: number, latitude: number, height: number) {
      const p = MercatorCoordinate.fromLngLat([lng, latitude], height)
      return new THREE.Vector3((p.x - origin.x) / unit, p.z / unit, (origin.y - p.y) / unit)
    },
    scale(lng: number, latitude: number) {
      return MercatorCoordinate.fromLngLat([lng, latitude]).meterInMercatorCoordinateUnits() / unit
    },
  }
}

export type StationView = {data: Snapshot; selectedId?: string; traffic: boolean}

/**
 * MapLibre owns the canvas, camera, depth buffer and tile lifecycle.
 * Masts are illustrative symbols (not measured antenna heights).
 */
export function stationLayer(
  site: Snapshot['site'],
  read: () => StationView,
  terrainAvailable: () => boolean,
): CustomLayerInterface {
  const frame = localFrame(site.lon, site.lat)
  const scene = new THREE.Scene()
  const camera = new THREE.Camera()
  const objects = new THREE.Group()
  scene.add(objects, new THREE.HemisphereLight('#ffffff', '#647956', 2))
  const sun = new THREE.DirectionalLight('#fff0d4', 2)
  sun.position.set(-1, 3, 2)
  scene.add(sun)
  const mastGeometry = new THREE.BoxGeometry(0.13, 1, 0.13)
  const capGeometry = new THREE.BoxGeometry(0.35, 0.2, 0.35)
  const pulseGeometry = new THREE.SphereGeometry(0.12, 8, 6)
  const mastMaterial = new THREE.MeshStandardMaterial({color: '#c4bcb0', flatShading: true})
  const normalMaterial = new THREE.MeshBasicMaterial({color: '#66e5ff'})
  const observerMaterial = new THREE.MeshBasicMaterial({color: '#ffd08a'})
  const selectedMaterial = new THREE.MeshBasicMaterial({color: '#ffffff'})
  const linkMaterials = {
    'direct-advert': new THREE.LineBasicMaterial({
      color: '#66e5ff',
      transparent: true,
      opacity: 0.9,
    }),
    inferred: new THREE.LineBasicMaterial({color: '#ffd08a', transparent: true, opacity: 0.75}),
    'neighbor-report': new THREE.LineBasicMaterial({
      color: '#a5b2b5',
      transparent: true,
      opacity: 0.45,
    }),
  }
  let map: LibreMap | undefined
  let renderer: THREE.WebGLRenderer | undefined
  let signature = ''
  let lastSample = -Infinity
  let dirty = true
  let previous: StationView | undefined
  const lastGood = new Map<string, {coordinate: string; height: number}>()
  const invalidate = () => {
    dirty = true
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
    const available = terrainAvailable() && map.isSourceLoaded(DEM)
    const size = THREE.MathUtils.clamp(
      (22 * 156543.03 * Math.cos((site.lat * Math.PI) / 180)) / 2 ** zoom,
      20,
      1800,
    )
    const anchors = data.nodes.slice(0, 500).flatMap((node) => {
      if (node.lon === null || node.lat === null || !validMapCoordinate(node.lon, node.lat))
        return []
      const coord: [number, number] = [node.lon, node.lat]
      if (!bounds.contains(coord)) return []
      const coordinate = coord.join(',')
      const height = available ? map!.queryTerrainElevation(coord) : null
      // The public sampler can return an implicit zero for absent tiles.
      // Keep last good data for the exact same coordinate while coverage changes.
      if (height !== null && Number.isFinite(height) && height !== 0) {
        lastGood.set(node.id, {coordinate, height})
      }
      const cached = lastGood.get(node.id)
      const anchor = terrainAnchor(
        cached?.coordinate === coordinate ? cached.height : null,
        EXAGGERATION,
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
      const group = new THREE.Group()
      group.position.copy(frame.point(...coord, anchor.modelBaseMeters))
      const scale = size * frame.scale(...coord)
      group.scale.setScalar(scale)
      const mast = new THREE.Mesh(mastGeometry, mastMaterial)
      mast.position.y = 0.5
      const cap = new THREE.Mesh(
        capGeometry,
        node.id === selectedId
          ? selectedMaterial
          : node.kind === 'observer'
            ? observerMaterial
            : normalMaterial,
      )
      cap.position.y = 1
      group.add(mast, cap)
      objects.add(group)
      tops.set(node.id, group.position.clone().add(new THREE.Vector3(0, scale, 0)))
    }
    if (!traffic) return
    for (const link of data.links.slice(0, 60)) {
      const a = tops.get(link.from)
      const b = tops.get(link.to)
      if (!a || !b || a.equals(b)) continue
      const midpoint = a.clone().lerp(b, 0.5)
      midpoint.y += Math.max(size, a.distanceTo(b) * 0.15)
      const curve = new THREE.QuadraticBezierCurve3(a, midpoint, b)
      const geometry = new THREE.BufferGeometry().setFromPoints(curve.getPoints(32))
      dynamicGeometries.push(geometry)
      objects.add(new THREE.Line(geometry, linkMaterials[link.confidence]))
      if (link.confidence !== 'neighbor-report' && Date.now() - link.time < 3500) {
        const mesh = new THREE.Mesh(pulseGeometry, selectedMaterial)
        mesh.scale.setScalar(size)
        objects.add(mesh)
        pulses.push({mesh, curve, time: link.time})
      }
    }
  }

  return {
    id: 'mesh-stations',
    type: 'custom',
    renderingMode: '3d',
    onAdd(instance, gl) {
      map = instance
      renderer = new THREE.WebGLRenderer({canvas: instance.getCanvas(), context: gl})
      renderer.autoClear = false
      map.on('move', invalidate)
      map.on('sourcedata', invalidate)
    },
    render(_gl, args) {
      if (!renderer || !map) return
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
      camera.projectionMatrix
        .fromArray(args.defaultProjectionData.mainMatrix)
        .multiply(frame.transform)
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      let animating = false
      for (const {mesh, curve, time} of pulses) {
        const t = (Date.now() - time) / 3500
        mesh.visible = t >= 0 && t <= 1
        if (mesh.visible) {
          mesh.position.copy(curve.getPoint(t))
          animating = true
        }
      }
      renderer.resetState()
      renderer.setViewport(0, 0, _gl.drawingBufferWidth, _gl.drawingBufferHeight)
      renderer.render(scene, camera)
      if (animating || dirty) map.triggerRepaint()
    },
    onRemove() {
      map?.off('move', invalidate)
      map?.off('sourcedata', invalidate)
      lastGood.clear()
      clearObjects()
      for (const resource of [
        mastGeometry,
        capGeometry,
        pulseGeometry,
        mastMaterial,
        normalMaterial,
        observerMaterial,
        selectedMaterial,
        ...Object.values(linkMaterials),
      ])
        resource.dispose()
      renderer?.dispose()
      renderer = undefined
      map = undefined
    },
  }
}
