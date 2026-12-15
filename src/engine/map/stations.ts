import {localPosition, ModuleLayer, type LayerModule} from 'maplibre-landmarks'
import type {Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import {renderedElevation, validMapCoordinate} from '../geo/mapElevation'
import type {Snapshot} from '../../shared/types'
import {LINK_WINDOW_MS} from '../../shared/api'
import {qualityColor, qualityOpacity} from '../../shared/linkQuality'
import {localFrame} from '../geo/mapFrame'
import {getStationPlacement, stationPlacementVersion} from './stationPlacement'
import {trafficFrameDelay} from './performance'
import {familyForKind, tipHeightM} from './stationModelCatalogue'
import {stationLayout} from './stationLayout'
import {pinholeCamera, projectedExtentPx} from './stationModels'
import {packetCurve, PacketTraffic} from './packetTraffic'
import {
  curveMayBeVisible,
  trafficAnchorHeight,
  trafficFrustum,
  visibleTrafficCandidates,
} from './trafficVisibility'
import {advanceGrowth, installLinkGrowth, LinkGrowth, type GrowthState} from './linkGrowth'
import type {PacketPresentation} from '../../shared/packetModels'
import type {MapConfig} from '../../shared/mapConfig'

export type StationView = {
  data: Snapshot
  selectedId?: string
  traffic: boolean
} & PacketPresentation

/** Traffic presentation sizes in world metres. Independent of landmark
 * dimensions: arcs stay readable without tracking any node height. */
const TRAFFIC_TUBE_RADIUS_M = 4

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
  const linkBaseOpacity = 0.9
  let map: LibreMap | undefined
  const packets = new PacketTraffic(objects, () => map?.triggerRepaint())
  const tops = new Map<string, THREE.Vector3>()
  const growth = new LinkGrowth()
  let lastSample = -Infinity
  let dirty = true
  let pathsDirty = false
  let previous: StationView | undefined
  let placementVersion = -1
  const lastGood = new Map<string, {coordinate: string; height: number}>()
  const invalidate = () => {
    dirty = true
  }
  const sourceChanged = (event: {sourceId?: string}) => {
    if (event.sourceId === 'elevation') invalidate()
  }
  type Visual = {
    mesh: THREE.Mesh<THREE.TubeGeometry, THREE.MeshBasicMaterial>
    curve: THREE.QuadraticBezierCurve3
    a: THREE.Vector3
    b: THREE.Vector3
    time: number
    persistent: boolean
    opacity: number
    growth: GrowthState
    reveal: {value: number}
  }
  const visuals = new Map<string, Visual>()

  function removeVisual(key: string, visual: Visual) {
    objects.remove(visual.mesh)
    visual.mesh.geometry.dispose()
    visual.mesh.material.dispose()
    visuals.delete(key)
  }
  function clearObjects() {
    for (const [key, visual] of visuals) removeVisual(key, visual)
  }

  function cameraState() {
    if (!map) return undefined
    const center = map.getCenter()
    const altitude = config.terrainEnabled
      ? (renderedElevation(map, [center.lng, center.lat]) ?? 0)
      : 0
    return pinholeCamera(
      frame.point(center.lng, center.lat, altitude),
      center.lat,
      map.getZoom(),
      map.getPitch(),
      map.getBearing(),
      map.getVerticalFieldOfView(),
      Math.max(1, map.getCanvas().clientHeight),
    )
  }

  function synchronize() {
    if (!map) return
    const {data, traffic} = read()
    if (!traffic) {
      clearObjects()
      lastGood.clear()
      tops.clear()
      map.getContainer().dataset.linkCount = '0'
      return
    }
    const now = Date.now()
    growth.prune(now)
    const bounds = map.getBounds()
    const coordinates = new Map<string, [number, number]>()
    const center = map.getCenter()
    const reference = config.terrainEnabled ? renderedElevation(map, [center.lng, center.lat]) : 0
    const limit = config.quality === 'performance' ? 20 : config.quality === 'balanced' ? 40 : 60
    const needed = new Set(data.links.flatMap((link) => [link.from, link.to]))
    tops.clear()
    pathsDirty = true
    for (const event of data.trafficEvents ?? []) {
      needed.add(event.from)
      needed.add(event.to)
    }
    const layout = stationLayout(data.nodes)
    for (const node of data.nodes) {
      if (!needed.has(node.id) || node.lon == null || node.lat == null) continue
      if (!validMapCoordinate(node.lon, node.lat)) continue
      const coord: [number, number] = layout.get(node.id)?.coord ?? [node.lon, node.lat]
      coordinates.set(node.id, coord)
      const placement = getStationPlacement(node.id)
      if (placement) {
        tops.set(node.id, placement.tip)
        continue
      }
      const coordinate = coord.join(',')
      const height = config.terrainEnabled ? renderedElevation(map, coord) : 0
      if (height !== null) lastGood.set(node.id, {coordinate, height})
      const cached = lastGood.get(node.id)
      const altitude = trafficAnchorHeight(
        height,
        cached?.coordinate === coordinate ? cached.height : undefined,
        reference,
      )
      if (altitude !== undefined)
        tops.set(node.id, frame.point(...coord, altitude + tipHeightM(familyForKind(node.kind))))
    }
    for (const id of lastGood.keys()) if (!needed.has(id)) lastGood.delete(id)
    const keep = new Set<string>()
    const camera = cameraState()
    let frustum: THREE.Frustum | undefined
    if (camera) {
      const canvas = map.getCanvas()
      const projected = new THREE.PerspectiveCamera(
        map.getVerticalFieldOfView(),
        Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight),
        0.1,
        10000000,
      )
      projected.position.copy(camera.position)
      const bearing = (map.getBearing() * Math.PI) / 180
      projected.up
        .set(Math.cos(bearing), 0, Math.sin(bearing))
        .cross(camera.direction)
        .normalize()
      projected.lookAt(camera.position.clone().add(camera.direction))
      projected.updateMatrixWorld(true)
      frustum = trafficFrustum(projected)
    }
    const candidates = visibleTrafficCandidates(
      data,
      now,
      (id) => tops.get(id),
      (curve, link) => {
        const a = coordinates.get(link.from)
        const b = coordinates.get(link.to)
        return !!(
          (a && bounds.contains(a)) ||
          (b && bounds.contains(b)) ||
          (frustum && curveMayBeVisible(curve, frustum))
        )
      },
      limit,
    )
    for (const {link, key, curve} of candidates) {
      const a = curve.v0
      const b = curve.v2
      keep.add(key)
      const state = growth.track(
        link,
        data,
        performance.now(),
        matchMedia('(prefers-reduced-motion: reduce)').matches,
      )
      let visual = visuals.get(key)
      if (visual && (visual.growth !== state || !visual.a.equals(a) || !visual.b.equals(b))) {
        removeVisual(key, visual)
        visual = undefined
      }
      if (!visual) {
        const geometry = new THREE.TubeGeometry(
          curve,
          config.quality === 'performance' ? 16 : 32,
          TRAFFIC_TUBE_RADIUS_M,
          4,
          false,
        )
        const material = new THREE.MeshBasicMaterial({transparent: true})
        const reveal = installLinkGrowth(geometry, material, state)
        const mesh = new THREE.Mesh(geometry, material)
        objects.add(mesh)
        visual = {
          mesh,
          growth: state,
          reveal,
          curve,
          a: a.clone(),
          b: b.clone(),
          time: link.time,
          persistent: !!link.persistent,
          opacity: qualityOpacity(link.quality, now),
        }
        visuals.set(key, visual)
      }
      visual.time = link.time
      visual.persistent = !!link.persistent
      visual.opacity = qualityOpacity(link.quality, now)
      visual.mesh.material.color.set(qualityColor(link.quality?.snr))
    }
    for (const [key, visual] of visuals) if (!keep.has(key)) removeVisual(key, visual)
    map.getContainer().dataset.linkCount = String(visuals.size)
  }

  const module: LayerModule = {
    onAdd({map: instance, scene}) {
      map = instance
      scene.add(root)
      map.on('move', invalidate)
      map.on('moveend', invalidate)
      map.on('sourcedata', sourceChanged)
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
      const currentVersion = stationPlacementVersion()
      const liveChanged = previous?.data.trafficEvents !== view.data.trafficEvents
      if (
        previous?.data.links !== view.data.links ||
        previous?.data.trafficEvents !== view.data.trafficEvents ||
        previous?.traffic !== view.traffic ||
        placementVersion !== currentVersion
      )
        dirty = true
      previous = view
      placementVersion = currentVersion
      const moving = !!map && (map.isZooming() || (config.quality !== 'quality' && map.isMoving()))
      if (dirty && (!moving || liveChanged || view.traffic) && now - lastSample >= 100) {
        lastSample = now
        dirty = false
        synchronize()
      }
      root.updateMatrixWorld(true)
      const wallTime = Date.now()
      let removed = false
      packets.ingest(view.data, view.traffic)
      const packetCamera = packets.hasWork ? cameraState() : undefined
      const packetRight = new THREE.Vector3()
      const packetUp = new THREE.Vector3()
      const packetOffset = new THREE.Vector3()
      if (packetCamera && map) {
        const bearing = (map.getBearing() * Math.PI) / 180
        packetRight.set(Math.cos(bearing), 0, Math.sin(bearing))
        packetUp.crossVectors(packetRight, packetCamera.direction)
      }
      for (const [key, visual] of visuals) {
        const age = Math.max(0, wallTime - visual.time)
        if (!visual.persistent && age >= LINK_WINDOW_MS) {
          removeVisual(key, visual)
          removed = true
          continue
        }
        visual.mesh.material.opacity = visual.persistent
          ? visual.opacity
          : linkBaseOpacity * (1 - age / LINK_WINDOW_MS)
        visual.mesh.visible = visual.mesh.material.opacity > 0.01
      }
      packets.render(
        view,
        config.quality,
        packetCamera?.position,
        (event) => packetCurve(tops.get(event.from), tops.get(event.to)),
        (point, size) => {
          if (!packetCamera || !map) return 0
          packetOffset.copy(point).sub(packetCamera.position)
          const depth = packetOffset.dot(packetCamera.direction)
          if (depth <= 1) return 0
          const canvas = map.getCanvas()
          const scale = packetCamera.pxPerUnitAtOne / depth
          if (
            Math.abs(packetOffset.dot(packetRight) * scale) > canvas.clientWidth * 0.65 ||
            Math.abs(packetOffset.dot(packetUp) * scale) > canvas.clientHeight * 0.65
          )
            return 0
          return projectedExtentPx(size, point, packetCamera)
        },
        pathsDirty,
      )
      pathsDirty = false
      let growing = 0
      let minReveal = 1
      for (const [key, visual] of visuals) {
        visual.reveal.value = advanceGrowth(visual.growth, packets.linkProgress(key), now)
        if (visual.reveal.value < 1) growing++
        minReveal = Math.min(minReveal, visual.reveal.value)
      }
      if (map) {
        map.getContainer().dataset.linkGrowing = String(growing)
        map.getContainer().dataset.linkReveal = String(minReveal)
        map.getContainer().dataset.packetModels = String(packets.count)
        map.getContainer().dataset.packetAssetNames = packets.activeNames
        map.getContainer().dataset.packetPulses = String(packets.pulseCount)
        if (removed) map.getContainer().dataset.linkCount = String(visuals.size)
      }
    },
    frame() {
      const now = Date.now()
      if (packets.hasWork || [...visuals.values()].some((visual) => visual.reveal.value < 1))
        return 16
      const times = [...visuals.values()]
        .filter((visual) => !visual.persistent)
        .map((visual) => visual.time)
      return trafficFrameDelay(
        times,
        now,
        dirty && !map?.isZooming() && !(config.quality !== 'quality' && map?.isMoving()),
        true,
        LINK_WINDOW_MS,
        0,
      )
    },
    onRemove() {
      map?.off('move', invalidate)
      map?.off('moveend', invalidate)
      map?.off('sourcedata', sourceChanged)
      lastGood.clear()
      clearObjects()
      packets.dispose()
      root.removeFromParent()
      map = undefined
    },
  }
  return new ModuleLayer('mesh-stations', module)
}
