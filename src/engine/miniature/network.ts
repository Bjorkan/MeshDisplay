import * as THREE from 'three'
import type {Node, Snapshot} from '../../shared/types'
import {LINK_WINDOW_MS} from '../../shared/api'
import {qualityColor, qualityOpacity} from '../../shared/linkQuality'
import {
  familyForKind,
  labelHeightM,
  stationScale,
  STATION_WORLD_HEIGHT_M,
  tipHeightM,
  nominalLod,
  nextRepresentation,
  type LodIndex,
  type StationRepresentation,
  type StationModelFamily,
} from '../map/stationModelCatalogue'
import {
  createInstanceBatch,
  loadStationAsset,
  updateBatchBounds,
  writeInstanceTransform,
  type StationAsset,
} from '../map/stationAssets'
import {local, type Frame} from './geometry'
import {cableTransform, RetroCableBatch} from '../map/retroAttachments'
import {stationLayout} from '../map/stationLayout'
import type {PresentedStation} from './stationPresentation'
import {packetCurve, PacketTraffic} from '../map/packetTraffic'
import {advanceGrowth, installLinkGrowth, LinkGrowth, type GrowthState} from '../map/linkGrowth'
import type {PacketPresentation} from '../../shared/packetModels'
import type {Quality} from '../../shared/quality'
import {
  linkHalfWidthLimit,
  retroLinkGeometry,
  retroLinkMaterial,
  RETRO_LINK_TRIANGLES,
  RETRO_MAX_LINKS,
} from './trafficGeometry'

type Placement = {node: Node; ground: THREE.Vector3; tip: THREE.Vector3; label: THREE.Vector3}
type LinkVisual = {
  beam: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
  curve: THREE.QuadraticBezierCurve3
  time: number
  persistent: boolean
  opacity: number
  growth: GrowthState
  reveal: {value: number}
}
const MAX = 500
const colors = {observer: '#66efff', room: '#ffc471', repeater: '#a8ffae'} as Record<string, string>

/** Shared fixed-size retro station catalogue with projected-size LOD. */
export class MiniatureNetwork {
  private readonly group = new THREE.Group()
  private readonly markers = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({size: 8, sizeAttenuation: false, vertexColors: true}),
  )
  private readonly viewportHeight = {value: 1}
  private readonly packets = new PacketTraffic(this.group, () => this.invalidate())
  private readonly assets = new Map<string, StationAsset>()
  private readonly requested = new Set<string>()
  private readonly batches = new Map<string, THREE.InstancedMesh[]>()
  private readonly representations = new Map<string, StationRepresentation>()
  private readonly cables = new RetroCableBatch(this.group, () => this.assetReady())
  private accessoryCount = 0
  private displaced = 0
  private lodSummary = ''
  private readonly placements = new Map<string, Placement>()
  private presented: Map<string, PresentedStation> | undefined
  private transitioning = false
  private pathsDirty = false
  private closeCount = 0
  private readonly visuals = new Map<string, LinkVisual>()
  private readonly growth = new LinkGrowth()
  private readonly labels = new Map<string, HTMLDivElement>()
  private disposed = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private selectedId: string | undefined
  private count = 0

  constructor(
    private readonly frame: Frame,
    private readonly height: (x: number, z: number) => number | null,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly host: HTMLDivElement,
    scene: THREE.Scene,
    private readonly invalidate: () => void,
    private readonly assetReady: () => void,
  ) {
    this.group.add(this.markers)
    scene.add(this.group)
    this.markers.frustumCulled = false
  }

  private asset(family: StationModelFamily, lod: LodIndex) {
    const key = family + '#' + lod
    if (!this.requested.has(key)) {
      this.requested.add(key)
      void loadStationAsset(family, lod)
        .then((asset) => {
          if (this.disposed) return
          this.assets.set(key, asset)
          this.assetReady()
        })
        .catch(() => {
          // Marker fallback remains visible on asset failure.
        })
    }
    return (
      this.assets.get(key) ??
      ([2, 1, 0] as const).map((other) => this.assets.get(family + '#' + other)).find(Boolean)
    )
  }

  setPresentation(layout: Map<string, PresentedStation>, transitioning: boolean) {
    this.presented = layout
    this.transitioning = transitioning
  }

  update(
    data: Snapshot,
    selectedId: string | undefined,
    names: boolean,
    traffic: boolean,
    geometryChanged = true,
  ) {
    if (this.disposed) return
    this.selectedId = selectedId
    if (!geometryChanged) {
      this.updateLinks(data, traffic)
      return
    }
    this.placements.clear()
    this.pathsDirty = true
    this.closeCount = 0
    const markerPositions: number[] = []
    const markerColors: number[] = []
    const assignments = new Map<string, {ground: THREE.Vector3; yaw: number; factor: number}[]>()
    const layout = this.presented ?? stationLayout(data.nodes)
    this.displaced = 0
    const cables: THREE.Matrix4[] = []
    const seen = new Set<string>()
    const camera = this.camera
    const focal = this.host.clientHeight / (2 * Math.tan((camera.fov * Math.PI) / 360))
    const direction = camera.getWorldDirection(new THREE.Vector3())
    const assign = (
      id: string,
      family: StationModelFamily,
      ground: THREE.Vector3,
      yaw: number,
      factor: number,
    ) => {
      seen.add(id)
      const depth = ground.clone().sub(camera.position).dot(direction)
      const projected = ground.clone().project(camera)
      const extent =
        depth > 1 && Math.abs(projected.x) <= 1.2 && Math.abs(projected.y) <= 1.2
          ? (STATION_WORLD_HEIGHT_M[family] * factor * focal) / depth
          : 0
      const previous = this.representations.get(id)
      // Keep the existing GLB representation during the transform. Re-evaluate
      // visual detail only after the presentation has settled.
      const lod =
        this.transitioning && previous !== undefined && previous !== 'marker'
          ? previous
          : previous === undefined
            ? nominalLod(extent)
            : nextRepresentation(previous, extent)
      this.representations.set(id, lod)
      if (lod === 'marker') return false
      const asset = this.asset(family, lod)
      if (!asset) return false
      const key = family + '#' + asset.lod
      const points = assignments.get(key) ?? []
      if (points.length >= MAX) return false
      points.push({ground, yaw, factor})
      assignments.set(key, points)
      return true
    }
    this.accessoryCount = 0
    this.count = 0
    for (const node of data.nodes.slice(0, MAX)) {
      if (
        node.lon == null ||
        node.lat == null ||
        !Number.isFinite(node.lon) ||
        !Number.isFinite(node.lat)
      )
        continue
      const position = layout.get(node.id)
      const factor = this.presented?.get(node.id)?.factor ?? 1
      if (factor < 0.99 && familyForKind(node.kind)) this.closeCount++
      const [x, z] = local(this.frame, ...(position?.coord ?? [node.lon, node.lat]))
      const yaw = position?.yaw ?? 0
      if (position?.offsetM && !node.assoc) this.displaced++
      const y = this.height(x, z)
      if (y === null) continue
      const family = familyForKind(node.kind)
      const ground = new THREE.Vector3(x, y, z)
      const associated = node.kind === 'observer' && !!node.assoc
      const modelled =
        !associated &&
        !!family &&
        !position?.markerOnly &&
        assign(node.id, family, ground, yaw, factor)
      if (modelled) this.count++
      this.placements.set(node.id, {
        node,
        ground,
        tip: ground
          .clone()
          .add(new THREE.Vector3(0, tipHeightM(family) * (family ? factor : 1), 0)),
        label: ground
          .clone()
          .add(
            new THREE.Vector3(
              0,
              labelHeightM(modelled ? family : null) * (modelled ? factor : 1),
              0,
            ),
          ),
      })
      if (!associated && (!modelled || !names)) {
        markerPositions.push(x, y + 3, z)
        const color = new THREE.Color(
          node.id === selectedId ? '#fff5a8' : (colors[node.kind] ?? '#b8e3cc'),
        )
        markerColors.push(color.r, color.g, color.b)
      }
      if (modelled && family && position?.accessory) {
        const [ax, az] = local(this.frame, ...position.accessory)
        const altitude = this.height(ax, az)
        if (altitude !== null) {
          const observer = new THREE.Vector3(ax, altitude, az)
          if (assign(node.id + '#acc', 'observer', observer, yaw, factor)) {
            this.accessoryCount++
            const cable = cableTransform(family, ground, observer, yaw, factor)
            if (cable) cables.push(cable)
          }
        }
      }
    }
    for (const id of this.representations.keys()) if (!seen.has(id)) this.representations.delete(id)
    const counts = new Map<StationRepresentation, number>()
    for (const lod of this.representations.values()) counts.set(lod, (counts.get(lod) ?? 0) + 1)
    this.lodSummary = ([0, 1, 2, 'marker'] as const)
      .map((lod) => lod + ':' + (counts.get(lod) ?? 0))
      .join(' ')
    this.cables.update(cables)
    for (const [family, meshes] of this.batches) {
      if (!assignments.has(family))
        for (const mesh of meshes) {
          mesh.count = 0
          mesh.visible = false
        }
    }
    for (const [family, positions] of assignments) {
      const asset = this.assets.get(family)!
      let meshes = this.batches.get(family)
      if (!meshes) {
        meshes = asset.primitives.map((primitive) => createInstanceBatch(primitive, MAX))
        this.batches.set(family, meshes)
        this.group.add(...meshes)
      }
      for (const [i, mesh] of meshes.entries()) {
        for (const [index, {ground, yaw, factor}] of positions.entries())
          writeInstanceTransform(
            mesh,
            index,
            ground,
            stationScale(asset.family) * factor,
            asset.primitives[i].matrix,
            yaw,
          )
        mesh.count = positions.length
        mesh.visible = true
        updateBatchBounds(mesh)
      }
    }
    this.markers.geometry.dispose()
    this.markers.geometry = new THREE.BufferGeometry()
    this.markers.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(markerPositions, 3),
    )
    this.markers.geometry.setAttribute('color', new THREE.Float32BufferAttribute(markerColors, 3))
    const nearest = [...this.placements.values()]
      .filter(({node}) => !node.assoc || node.id === selectedId)
      .sort(
        (a, b) =>
          Number(b.node.id === selectedId) - Number(a.node.id === selectedId) ||
          a.ground.distanceToSquared(camera.position) - b.ground.distanceToSquared(camera.position),
      )
      .slice(0, names ? 40 : 0)
    const wanted = new Set(nearest.map(({node}) => node.id))
    for (const [id, label] of this.labels) {
      if (!wanted.has(id)) {
        label.remove()
        this.labels.delete(id)
      }
    }
    for (const {node} of nearest) {
      let label = this.labels.get(node.id)
      if (!label) {
        label = document.createElement('div')
        label.className = 'miniature-label'
        this.labels.set(node.id, label)
        this.host.append(label)
      }
      label.textContent = node.name
      label.dataset.selected = String(node.id === selectedId)
    }
    this.updateLinks(data, traffic)
  }

  updateLinks(data: Snapshot, enabled: boolean) {
    const keep = new Set<string>()
    const now = Date.now()
    this.growth.prune(now)
    for (const link of enabled ? data.links : []) {
      if (keep.size >= RETRO_MAX_LINKS) break
      const a = this.placements.get(link.from)?.tip
      const b = this.placements.get(link.to)?.tip
      if (!a || !b || a.equals(b) || (!link.persistent && now - link.time >= LINK_WINDOW_MS))
        continue
      const key = link.from + '>' + link.to
      if (keep.has(key)) continue
      keep.add(key)
      const state = this.growth.track(
        link,
        data,
        performance.now(),
        matchMedia('(prefers-reduced-motion: reduce)').matches,
      )
      let visual = this.visuals.get(key)
      if (
        visual &&
        (visual.growth !== state || !visual.curve.v0.equals(a) || !visual.curve.v2.equals(b))
      ) {
        this.removeLink(key, visual)
        visual = undefined
      }
      if (!visual) {
        const mid = a.clone().lerp(b, 0.5)
        mid.y += Math.max(60, a.distanceTo(b) * 0.2)
        const curve = new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone())
        const maxHalfWidth = linkHalfWidthLimit(a.distanceTo(b))
        const beam = new THREE.Mesh(
          retroLinkGeometry(curve, maxHalfWidth),
          retroLinkMaterial(this.viewportHeight, maxHalfWidth),
        )
        const reveal = installLinkGrowth(beam.geometry, beam.material, state)
        visual = {
          beam,
          growth: state,
          reveal,
          curve,
          time: link.time,
          persistent: !!link.persistent,
          opacity: qualityOpacity(link.quality, now),
        }
        this.group.add(beam)
        this.visuals.set(key, visual)
      }
      visual.time = link.time
      visual.persistent = !!link.persistent
      visual.opacity = qualityOpacity(link.quality, now)
      visual.beam.material.color.set(qualityColor(link.quality?.snr))
    }
    for (const [key, visual] of this.visuals) if (!keep.has(key)) this.removeLink(key, visual)
    this.animate()
  }

  private removeLink(key: string, visual: LinkVisual) {
    visual.beam.removeFromParent()
    visual.beam.geometry.dispose()
    visual.beam.material.dispose()
    this.visuals.delete(key)
  }

  private animate = () => {
    clearTimeout(this.timer)
    if (this.disposed) return
    const now = Date.now()
    let fading = false
    for (const [key, visual] of this.visuals) {
      const age = Math.max(0, now - visual.time)
      if (!visual.persistent && age >= LINK_WINDOW_MS) {
        this.removeLink(key, visual)
        continue
      }
      visual.beam.material.opacity = visual.persistent
        ? visual.opacity
        : 0.9 * (1 - age / LINK_WINDOW_MS)
      fading ||= !visual.persistent
    }
    if (fading) this.timer = setTimeout(this.animate, 250)
    this.invalidate()
  }

  prepareFrame(
    height: number,
    data: Snapshot,
    enabled: boolean,
    settings: PacketPresentation,
    quality: Quality,
  ) {
    this.viewportHeight.value = Math.max(1, height)
    this.packets.ingest(data, enabled)
    const focal = height / (2 * Math.tan((this.camera.fov * Math.PI) / 360))
    const direction = this.camera.getWorldDirection(new THREE.Vector3())
    const offset = new THREE.Vector3()
    const projected = new THREE.Vector3()
    this.packets.render(
      settings,
      quality,
      this.camera.position,
      (event) =>
        packetCurve(this.placements.get(event.from)?.tip, this.placements.get(event.to)?.tip),
      (point, size) => {
        const depth = offset.copy(point).sub(this.camera.position).dot(direction)
        projected.copy(point).project(this.camera)
        if (
          depth <= 1 ||
          Math.abs(projected.x) > 1.15 ||
          Math.abs(projected.y) > 1.15 ||
          Math.abs(projected.z) > 1
        )
          return 0
        return (size * focal) / depth
      },
      this.pathsDirty,
    )
    this.pathsDirty = false
    const now = performance.now()
    let growing = false
    for (const [key, visual] of this.visuals) {
      visual.reveal.value = advanceGrowth(visual.growth, this.packets.linkProgress(key), now)
      growing ||= visual.reveal.value < 1
    }
    if (this.packets.hasWork || growing) this.invalidate()
  }

  positionLabels(width: number, height: number) {
    const point = new THREE.Vector3()
    const occupied = new Set<string>()
    for (const [id, label] of this.labels) {
      const placement = this.placements.get(id)
      if (!placement) continue
      point.copy(placement.label).project(this.camera)
      const x = ((point.x + 1) * width) / 2
      const y = ((1 - point.y) * height) / 2
      const cell = Math.floor(x / 100) + ':' + Math.floor(y / 26)
      const visible =
        point.z >= -1 &&
        point.z <= 1 &&
        x >= 0 &&
        x <= width &&
        y >= 0 &&
        y <= height &&
        (!occupied.has(cell) || id === this.selectedId)
      label.hidden = !visible
      if (visible) {
        occupied.add(cell)
        label.style.transform =
          'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-100%)'
      }
    }
  }

  pick(x: number, y: number, width: number, height: number) {
    let best: string | null = null
    let distance = 24 ** 2
    const point = new THREE.Vector3()
    for (const [id, placement] of this.placements) {
      if (placement.node.assoc) continue
      for (const anchor of [placement.ground, placement.label]) {
        point.copy(anchor).project(this.camera)
        if (point.z < -1 || point.z > 1) continue
        const d = (((point.x + 1) * width) / 2 - x) ** 2 + (((1 - point.y) * height) / 2 - y) ** 2
        if (d < distance) {
          distance = d
          best = id
        }
      }
    }
    return best
  }

  stats() {
    return {
      stationCount: this.count,
      stationAccessory: this.accessoryCount,
      stationDisplaced: this.displaced,
      stationCloseCount: this.closeCount,
      stationCables: this.cables.count,
      stationLod: this.lodSummary,
      stationMarkers: this.markers.geometry.getAttribute('position')?.count ?? 0,
      linkCount: this.visuals.size,
      linkGrowing: [...this.visuals.values()].filter((visual) => visual.reveal.value < 1).length,
      linkReveal: Math.min(1, ...[...this.visuals.values()].map((visual) => visual.reveal.value)),
      packetModels: this.packets.count,
      packetAssetNames: this.packets.activeNames,
      packetPulses: this.packets.pulseCount,
      linkTriangles: this.visuals.size * RETRO_LINK_TRIANGLES,
    }
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.timer)
    for (const [key, visual] of this.visuals) this.removeLink(key, visual)
    for (const label of this.labels.values()) label.remove()
    this.labels.clear()
    for (const meshes of this.batches.values()) for (const mesh of meshes) mesh.dispose()
    this.cables.dispose()
    this.packets.dispose()
    this.markers.geometry.dispose()
    this.markers.material.dispose()
    this.group.removeFromParent()
  }
}
