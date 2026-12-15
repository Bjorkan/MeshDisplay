import {localPosition, ModuleLayer, type LayerModule} from 'maplibre-landmarks'
import type {Map as LibreMap} from 'maplibre-gl'
import * as THREE from 'three'
import {renderedElevation, terrainAnchor, validMapCoordinate} from '../geo/mapElevation'
import type {Snapshot} from '../../shared/types'
import {LINK_WINDOW_MS} from '../../shared/api'
import {linkTrafficTime, qualityColor, qualityOpacity} from '../../shared/linkQuality'
import {localFrame} from '../geo/mapFrame'
import {getStationPlacement, stationPlacementVersion} from './stationPlacement'
import {trafficFrameDelay} from './performance'
import {familyForKind, tipHeightM} from './stationModelCatalogue'
import {stationLayout} from './stationLayout'
import {pinholeCamera, projectedExtentPx} from './stationModels'
import {PacketInstances} from './packetInstances'
import {packetSizeM, type PacketPresentation} from '../../shared/packetModels'
import type {MapConfig} from '../../shared/mapConfig'

export type StationView = {
  data: Snapshot
  selectedId?: string
  traffic: boolean
} & PacketPresentation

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
  const linkBaseOpacity = 0.9
  let map: LibreMap | undefined
  const packets = new PacketInstances(objects, () => map?.triggerRepaint())
  let lastSample = -Infinity
  let dirty = true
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
    pulse: THREE.Mesh
    curve: THREE.QuadraticBezierCurve3
    a: THREE.Vector3
    b: THREE.Vector3
    time: number
    trafficAt: number | null
    payloadType: number | null | undefined
    persistent: boolean
    opacity: number
  }
  const visuals = new Map<string, Visual>()
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

  function removeVisual(key: string, visual: Visual) {
    objects.remove(visual.mesh, visual.pulse)
    visual.mesh.geometry.dispose()
    visual.mesh.material.dispose()
    visuals.delete(key)
  }
  function clearObjects() {
    for (const [key, visual] of visuals) removeVisual(key, visual)
  }

  function synchronize() {
    if (!map) return
    const {data, traffic} = read()
    if (!traffic) {
      clearObjects()
      lastGood.clear()
      map.getContainer().dataset.linkCount = '0'
      return
    }
    const now = Date.now()
    const bounds = map.getBounds()
    const limit = config.quality === 'performance' ? 20 : config.quality === 'balanced' ? 40 : 60
    const links = data.links.filter((link) => link.persistent || now - link.time < LINK_WINDOW_MS)
    const needed = new Set(links.flatMap((link) => [link.from, link.to]))
    const tops = new Map<string, THREE.Vector3>()
    const layout = stationLayout(data.nodes)
    for (const node of data.nodes) {
      if (!needed.has(node.id) || node.lon == null || node.lat == null) continue
      if (!validMapCoordinate(node.lon, node.lat)) continue
      const coord: [number, number] = layout.get(node.id)?.coord ?? [node.lon, node.lat]
      if (!bounds.contains(coord)) continue
      const placement = getStationPlacement(node.id)
      if (placement) {
        tops.set(node.id, placement.tip)
        continue
      }
      const coordinate = coord.join(',')
      const height = config.terrainEnabled ? renderedElevation(map, coord) : 0
      if (height !== null) lastGood.set(node.id, {coordinate, height})
      const cached = lastGood.get(node.id)
      const anchor = terrainAnchor(
        !config.terrainEnabled ? 0 : cached?.coordinate === coordinate ? cached.height : null,
        config.exaggeration,
        tipHeightM(familyForKind(node.kind)),
      )
      if (anchor) tops.set(node.id, frame.point(...coord, anchor.modelBaseMeters))
    }
    for (const id of lastGood.keys()) if (!needed.has(id)) lastGood.delete(id)
    const keep = new Set<string>()
    for (const link of links) {
      if (keep.size >= limit) break
      const a = tops.get(link.from)
      const b = tops.get(link.to)
      if (!a || !b || a.equals(b)) continue
      const key = link.from + '>' + link.to
      if (keep.has(key)) continue
      keep.add(key)
      let visual = visuals.get(key)
      if (visual && (!visual.a.equals(a) || !visual.b.equals(b))) {
        removeVisual(key, visual)
        visual = undefined
      }
      if (!visual) {
        const midpoint = a.clone().lerp(b, 0.5)
        midpoint.y += Math.max(TRAFFIC_MIN_LIFT_M, a.distanceTo(b) * TRAFFIC_LIFT_FACTOR)
        const curve = new THREE.QuadraticBezierCurve3(a.clone(), midpoint, b.clone())
        const geometry = new THREE.TubeGeometry(
          curve,
          config.quality === 'performance' ? 16 : 32,
          TRAFFIC_TUBE_RADIUS_M,
          4,
          false,
        )
        const material = new THREE.MeshBasicMaterial({transparent: true})
        const mesh = new THREE.Mesh(geometry, material)
        const pulse = new THREE.Mesh(pulseGeometry, selectedMaterial)
        pulse.visible = false
        objects.add(mesh, pulse)
        visual = {
          mesh,
          pulse,
          curve,
          a: a.clone(),
          b: b.clone(),
          time: link.time,
          trafficAt: linkTrafficTime(link),
          payloadType: link.payloadType,
          persistent: !!link.persistent,
          opacity: qualityOpacity(link.quality, now),
        }
        visuals.set(key, visual)
      }
      visual.time = link.time
      visual.trafficAt = linkTrafficTime(link)
      visual.payloadType = link.payloadType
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
      if (
        previous?.data.links !== view.data.links ||
        previous?.traffic !== view.traffic ||
        placementVersion !== currentVersion
      )
        dirty = true
      previous = view
      placementVersion = currentVersion
      const moving = !!map && (map.isZooming() || (config.quality !== 'quality' && map.isMoving()))
      if (dirty && !moving && now - lastSample >= 100) {
        lastSample = now
        dirty = false
        synchronize()
      }
      root.updateMatrixWorld(true)
      const wallTime = Date.now()
      let removed = false
      packets.begin()
      const showPackets = view.packetDisplay !== 'off'
      const sizeM = packetSizeM(view.packetSize)
      const modelMode =
        showPackets && view.packetDisplay !== 'pulse' && config.quality === 'quality'
      let packetCamera: ReturnType<typeof pinholeCamera> | undefined
      if (
        modelMode &&
        !reducedMotion &&
        map &&
        [...visuals.values()].some(
          (visual) =>
            visual.trafficAt != null &&
            wallTime - visual.trafficAt >= 0 &&
            wallTime - visual.trafficAt < TRAFFIC_PULSE_WINDOW_MS,
        )
      ) {
        const center = map.getCenter()
        const altitude = config.terrainEnabled
          ? (renderedElevation(map, [center.lng, center.lat]) ?? 0)
          : 0
        packetCamera = pinholeCamera(
          frame.point(center.lng, center.lat, altitude),
          center.lat,
          map.getZoom(),
          map.getPitch(),
          map.getBearing(),
          map.getVerticalFieldOfView(),
          Math.max(1, map.getCanvas().clientHeight),
        )
      }
      for (const [key, visual] of visuals) {
        const age = Math.max(0, wallTime - visual.time)
        if (!visual.persistent && age >= LINK_WINDOW_MS) {
          removeVisual(key, visual)
          removed = true
          continue
        }
        const t =
          visual.trafficAt === null
            ? Infinity
            : (wallTime - visual.trafficAt) / TRAFFIC_PULSE_WINDOW_MS
        visual.pulse.visible = showPackets && !reducedMotion && t >= 0 && t <= 1
        if (visual.pulse.visible) {
          visual.curve.getPoint(t, visual.pulse.position)
          visual.pulse.scale.setScalar(sizeM / 6)
          if (
            packetCamera &&
            packets.add(
              visual.payloadType,
              visual.pulse.position,
              t,
              sizeM,
              projectedExtentPx(sizeM, visual.pulse.position, packetCamera),
            )
          )
            visual.pulse.visible = false
        }
        visual.mesh.material.opacity = visual.persistent
          ? visual.opacity
          : linkBaseOpacity * (1 - age / LINK_WINDOW_MS)
        visual.mesh.visible = visual.mesh.material.opacity > 0.01
      }
      packets.end()
      if (map) {
        map.getContainer().dataset.packetModels = String(packets.count)
        map.getContainer().dataset.packetAssetNames = packets.activeNames
        map.getContainer().dataset.packetPulses = String(
          [...visuals.values()].filter((visual) => visual.pulse.visible).length,
        )
        if (removed) map.getContainer().dataset.linkCount = String(visuals.size)
      }
    },
    frame() {
      const now = Date.now()
      const times = [...visuals.values()].flatMap((visual) =>
        !visual.persistent
          ? [visual.time]
          : !reducedMotion &&
              previous?.packetDisplay !== 'off' &&
              visual.trafficAt != null &&
              now - visual.trafficAt < TRAFFIC_PULSE_WINDOW_MS
            ? [visual.trafficAt]
            : [],
      )
      return trafficFrameDelay(
        times,
        now,
        dirty && !map?.isZooming() && !(config.quality !== 'quality' && map?.isMoving()),
        reducedMotion || previous?.packetDisplay === 'off',
        LINK_WINDOW_MS,
        TRAFFIC_PULSE_WINDOW_MS,
      )
    },
    onRemove() {
      map?.off('move', invalidate)
      map?.off('moveend', invalidate)
      map?.off('sourcedata', sourceChanged)
      lastGood.clear()
      clearObjects()
      packets.dispose()
      for (const resource of [pulseGeometry, selectedMaterial]) resource.dispose()
      root.removeFromParent()
      map = undefined
    },
  }
  return new ModuleLayer('mesh-stations', module)
}
