import * as THREE from 'three'
import type {Node, PacketHighlight, Snapshot} from '../../shared/types'
import {HistoricalReplay} from './historicalReplay'
import {stationBubbleContent} from './stationBubble'
import {PacketLabels, type ScreenBox} from './packetLabels'
import {NodeReactions} from './nodeReactions'
import {
  createStationMarkerMaterial,
  MARKER_SIZE_PX,
  markerColor,
  markerSize,
} from './stationMarkers'
import type {FollowSample} from './packetFollow'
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
import {validMapCoordinate} from '../geo/mapElevation'
import {
  curveMayBeVisible,
  trafficAnchorHeight,
  trafficFrustum,
  visibleTrafficCandidates,
} from '../map/trafficVisibility'
import {cableTransform, RetroCableBatch} from '../map/retroAttachments'
import {stationLayout} from '../map/stationLayout'
import type {PresentedStation} from './stationPresentation'
import {packetCurve, PacketTraffic} from '../map/packetTraffic'
import {
  advanceGrowth,
  installLinkGrowth,
  LinkGrowth,
  linkRetraction,
  type GrowthState,
} from '../map/linkGrowth'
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
  retract: {value: number}
  from: string
  to: string
}
const MAX = 500

/** Shared fixed-size retro station catalogue with projected-size LOD. */
export class MiniatureNetwork {
  private readonly group = new THREE.Group()
  private readonly markers = new THREE.Points(
    new THREE.BufferGeometry(),
    createStationMarkerMaterial(),
  )
  private readonly viewportHeight = {value: 1}
  private readonly packets = new PacketTraffic(this.group, () => this.invalidate())
  private readonly reactions = new NodeReactions(this.group)
  private readonly observerAnchors = new Map<string, THREE.Vector3>()
  private readonly assets = new Map<string, StationAsset>()
  private readonly requested = new Set<string>()
  private readonly batches = new Map<string, THREE.InstancedMesh[]>()
  private readonly batchOwners = new Map<THREE.InstancedMesh, string[]>()
  private readonly markerOwners = new Set<string>()
  private readonly representations = new Map<string, StationRepresentation>()
  private readonly cables = new RetroCableBatch(this.group, () => this.assetReady())
  private accessoryCount = 0
  private displaced = 0
  private lodSummary = ''
  private readonly placements = new Map<string, Placement>()
  private trafficTops = new Map<string, THREE.Vector3>()
  private readonly trafficHeights = new Map<string, {coordinate: string; height: number}>()
  private readonly trafficCamera = new THREE.Matrix4()
  private readonly trafficProjection = new THREE.Matrix4()
  private lastTrafficViewAt = -Infinity
  private presented: Map<string, PresentedStation> | undefined
  private transitioning = false
  private pathsDirty = false
  private closeCount = 0
  private readonly visuals = new Map<string, LinkVisual>()
  private readonly growth = new LinkGrowth()
  private readonly labels = new Map<string, HTMLDivElement>()
  private readonly packetLabels: PacketLabels
  readonly replay: HistoricalReplay
  readonly followSamples: FollowSample[] = []
  followSampledAt = -Infinity
  private bubbleBox: ScreenBox | undefined
  private bubble: HTMLDivElement | undefined
  private bubbleKey = ''
  private bubbleWidth = 0
  private bubbleHeight = 0
  private bubbleScale = 0
  private bubbleViewportWidth = 0
  private bubbleData: Snapshot | undefined
  private bubbleUpdatedAt = -Infinity
  private bubbleSubject: string | undefined
  private neighborCaption: HTMLDivElement | undefined
  private disposed = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private selectedId: string | undefined
  private count = 0

  constructor(
    private readonly frame: Frame,
    private readonly height: (x: number, z: number) => number | null,
    private readonly trafficHeight: (x: number, z: number) => number | null,
    private readonly referenceHeight: () => number | null,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly host: HTMLDivElement,
    scene: THREE.Scene,
    private readonly invalidate: () => void,
    private readonly assetReady: () => void,
  ) {
    this.packetLabels = new PacketLabels(host, camera, height)
    this.replay = new HistoricalReplay(this.group, host)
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
    this.observerAnchors.clear()
    this.pathsDirty = true
    this.closeCount = 0
    const markerPositions: number[] = []
    const markerColors: number[] = []
    const markerSizes: number[] = []
    const assignments = new Map<string, {id: string; ground: THREE.Vector3; yaw: number; factor: number}[]>()
    this.batchOwners.clear()
    this.markerOwners.clear()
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
      points.push({id, ground, yaw, factor})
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
              modelled ? labelHeightM(family) * factor : tipHeightM(family) * factor + 18,
              0,
            ),
          ),
      })
      if (!associated && !modelled) {
        this.markerOwners.add(node.id)
        // Use the logical antenna anchor, not a dot half buried in the ground.
        // Full station models are already their own visual representation.
        const tip = this.placements.get(node.id)!.tip
        markerPositions.push(tip.x, tip.y, tip.z)
        const color = new THREE.Color(markerColor(node.kind, node.id === selectedId))
        markerColors.push(color.r, color.g, color.b)
        markerSizes.push(markerSize(node.id === selectedId))
      }
      if (modelled && family && position?.accessory) {
        const [ax, az] = local(this.frame, ...position.accessory)
        const altitude = this.height(ax, az)
        if (altitude !== null) {
          const observer = new THREE.Vector3(ax, altitude, az)
          if (assign(node.id + '#acc', 'observer', observer, yaw, factor)) {
            this.accessoryCount++
            const anchor = observer
              .clone()
              .add(new THREE.Vector3(0, tipHeightM('observer') * factor, 0))
            for (const id of node.observerIds ?? []) this.observerAnchors.set(id, anchor)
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
        this.batchOwners.set(mesh, positions.map(({id}) => id.endsWith('#acc') ? id.slice(0, -4) : id))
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
    this.markers.geometry.setAttribute(
      'markerSize',
      new THREE.Float32BufferAttribute(markerSizes, 1),
    )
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

  private updateTrafficAnchors(data: Snapshot) {
    const needed = new Set<string>()
    for (const edge of [...data.links, ...(data.trafficEvents ?? [])]) {
      needed.add(edge.from)
      needed.add(edge.to)
    }
    const next = new Map<string, THREE.Vector3>()
    const layout = this.presented ?? stationLayout(data.nodes)
    const reference =
      this.referenceHeight() ?? this.placements.values().next().value?.ground.y ?? null
    for (const node of data.nodes) {
      if (!needed.has(node.id) || node.lon == null || node.lat == null) continue
      if (!validMapCoordinate(node.lon, node.lat)) continue
      const coord: [number, number] = layout.get(node.id)?.coord ?? [node.lon, node.lat]
      const coordinate = coord.join(',')
      const [x, z] = local(this.frame, ...coord)
      const placement = this.placements.get(node.id)
      const matches = placement && placement.ground.x === x && placement.ground.z === z
      const sampled = matches ? placement.ground.y : this.trafficHeight(x, z)
      if (sampled !== null && Number.isFinite(sampled))
        this.trafficHeights.set(node.id, {coordinate, height: sampled})
      const cached = this.trafficHeights.get(node.id)
      const altitude = trafficAnchorHeight(
        sampled,
        cached?.coordinate === coordinate ? cached.height : undefined,
        reference,
      )
      if (altitude === undefined) continue
      const family = familyForKind(node.kind)
      const factor = this.presented?.get(node.id)?.factor ?? 1
      next.set(
        node.id,
        new THREE.Vector3(x, altitude + tipHeightM(family) * (family ? factor : 1), z),
      )
    }
    for (const id of this.trafficHeights.keys()) if (!needed.has(id)) this.trafficHeights.delete(id)
    this.pathsDirty ||=
      next.size !== this.trafficTops.size ||
      [...next].some(
        ([id, point]) => !point.equals(this.trafficTops.get(id) ?? new THREE.Vector3(NaN)),
      )
    this.trafficTops = next
  }

  updateLinks(data: Snapshot, enabled: boolean) {
    const keep = new Set<string>()
    const now = Date.now()
    this.growth.prune(now)
    this.trafficCamera.copy(this.camera.matrixWorld)
    this.trafficProjection.copy(this.camera.projectionMatrix)
    this.lastTrafficViewAt = performance.now()
    if (enabled) this.updateTrafficAnchors(data)
    else this.trafficTops.clear()
    const frustum = trafficFrustum(this.camera)
    const candidates = enabled
      ? visibleTrafficCandidates(
          data,
          now,
          (id) => this.trafficTops.get(id),
          (curve) => curveMayBeVisible(curve, frustum),
          RETRO_MAX_LINKS,
          true,
        )
      : []
    for (const {key, link, curve} of candidates) {
      const a = curve.v0
      const b = curve.v2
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
        const maxHalfWidth = linkHalfWidthLimit(a.distanceTo(b))
        const beam = new THREE.Mesh(
          retroLinkGeometry(curve, maxHalfWidth),
          retroLinkMaterial(this.viewportHeight, maxHalfWidth),
        )
        const retract = {value: 0}
        const reverse = this.visuals.get(link.to + '>' + link.from)
        if (reverse && reverse.reveal.value >= 1) state.value = 1
        const reveal = installLinkGrowth(beam.geometry, beam.material, state, retract)
        visual = {
          beam,
          growth: state,
          reveal,
          retract,
          from: link.from,
          to: link.to,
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
    const ids = new Set(data.nodes.map((node) => node.id))
    const pairs = new Set(candidates.map(({link}) => [link.from, link.to].sort().join('>')))
    for (const [key, visual] of this.visuals) {
      if (keep.has(key)) continue
      // Retain already-visible expired edges only for their short erase.
      if (
        enabled &&
        !visual.persistent &&
        ids.has(visual.from) &&
        ids.has(visual.to) &&
        !pairs.has([visual.from, visual.to].sort().join('>')) &&
        now - visual.time >= LINK_WINDOW_MS &&
        linkRetraction(visual.time, now) < 1 &&
        curveMayBeVisible(visual.curve, frustum) &&
        keep.size < RETRO_MAX_LINKS
      ) {
        keep.add(key)
      } else this.removeLink(key, visual)
    }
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
    let nextExpiry = Infinity
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const [key, visual] of this.visuals) {
      const retract = linkRetraction(visual.time, now, visual.persistent, reduced)
      if (retract >= 1) {
        this.removeLink(key, visual)
        continue
      }
      visual.retract.value = retract
      visual.beam.material.opacity = visual.persistent ? visual.opacity : 0.9
      if (!visual.persistent && now < visual.time + LINK_WINDOW_MS)
        nextExpiry = Math.min(nextExpiry, visual.time + LINK_WINDOW_MS)
    }
    if (Number.isFinite(nextExpiry))
      this.timer = setTimeout(this.animate, Math.max(1, nextExpiry - now))
    this.invalidate()
  }

  startReplay(highlight: PacketHighlight, data: Snapshot, timeZone?: string) {
    const nodes = new Map(data.nodes.map((node) => [node.id, node]))
    return this.replay.start(
      highlight,
      (id) => {
        const placement = this.placements.get(id)
        if (placement) return placement.tip
        const node = nodes.get(id)
        if (!node || node.lon === null || node.lat === null) return undefined
        const [x, z] = local(this.frame, node.lon, node.lat)
        const ground = this.height(x, z)
        return ground === null
          ? undefined
          : new THREE.Vector3(x, ground + tipHeightM(familyForKind(node.kind)), z)
      },
      timeZone,
    )
  }

  prepareFrame(
    height: number,
    data: Snapshot,
    enabled: boolean,
    settings: PacketPresentation,
    quality: Quality,
    subject?: string,
    textScale = 1,
  ) {
    this.viewportHeight.value = Math.max(1, height)
    if (
      enabled &&
      performance.now() - this.lastTrafficViewAt >= 100 &&
      (!this.trafficCamera.equals(this.camera.matrixWorld) ||
        !this.trafficProjection.equals(this.camera.projectionMatrix))
    )
      this.updateLinks(data, enabled)
    this.packets.ingest(data, enabled)
    this.followSamples.length = 0
    this.followSampledAt = performance.now()
    this.packetLabels.begin(
      data.nodes,
      enabled && settings.packetNames !== false,
      quality,
      subject,
      settings.publicChat === true,
      textScale,
    )
    const focal = height / (2 * Math.tan((this.camera.fov * Math.PI) / 360))
    const direction = this.camera.getWorldDirection(new THREE.Vector3())
    const offset = new THREE.Vector3()
    const projected = new THREE.Vector3()
    this.packets.render(
      settings,
      quality,
      this.camera.position,
      (event) => packetCurve(this.trafficTops.get(event.from), this.trafficTops.get(event.to)),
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
      (event, position, t, extent) => {
        this.packetLabels.sample(event, position, t, extent)
        if (event.packetRef)
          this.followSamples.push({event, x: position.x, y: position.y, z: position.z, t})
      },
      (event, phase, at) => this.reactions.record(event, phase, at),
    )
    this.pathsDirty = false
    const now = performance.now()
    let growing = false
    const wallNow = Date.now()
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const [key, visual] of this.visuals) {
      const retract = linkRetraction(visual.time, wallNow, visual.persistent, reduced)
      if (retract >= 1) {
        this.removeLink(key, visual)
        continue
      }
      visual.retract.value = retract
      visual.reveal.value = advanceGrowth(visual.growth, this.packets.linkProgress(key), now)
      growing ||=
        visual.reveal.value < 1 ||
        (!visual.persistent && wallNow >= visual.time + LINK_WINDOW_MS)
    }
    const reacting = this.reactions.render(
      now,
      enabled &&
        settings.packetDisplay !== 'off' &&
        settings.nodeReactions !== false &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches,
      quality,
      this.camera,
      height,
      (id) => this.observerAnchors.get(id) ?? this.placements.get(id)?.tip,
    )
    if (this.packets.hasWork || growing || reacting) this.invalidate()
  }

  /** Use the real rendered placement (including collision layout and scale),
   * not the label, which can remain visible above an obscured sculpture. */
  stationSightTarget(id: string) {
    const placement = this.placements.get(id)
    if (!placement) return undefined
    return placement.ground.clone().lerp(placement.tip, 0.3)
  }

  positionLabels(
    width: number,
    height: number,
    data: Snapshot,
    subject?: string,
    textScale = 1,
    neighborId?: string,
  ) {
    const neighbor = neighborId && data.nodes.find((node) => node.id === neighborId)
    if (neighbor) {
      if (!this.neighborCaption) {
        this.neighborCaption = document.createElement('div')
        this.neighborCaption.className = 'neighbor-caption'
        this.host.append(this.neighborCaption)
      }
      this.neighborCaption.textContent = 'Towards ' + neighbor.name
      this.neighborCaption.hidden = false
    } else if (this.neighborCaption) this.neighborCaption.hidden = true
    const point = new THREE.Vector3()
    const bubbleId = this.positionBubble(width, height, data, subject, point, textScale)
    const occupied = new Set<string>()
    const avoid: ScreenBox[] = this.bubbleBox ? [this.bubbleBox] : []
    for (const [id, label] of this.labels) {
      const placement = this.placements.get(id)
      if (!placement) continue
      point.copy(placement.label).project(this.camera)
      const x = ((point.x + 1) * width) / 2
      const y = ((1 - point.y) * height) / 2
      const cell = Math.floor(x / (100 * textScale)) + ':' + Math.floor(y / (26 * textScale))
      const visible =
        id !== bubbleId &&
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
        const half = Math.min(120, Math.max(20, (label.textContent?.length ?? 0) * 4)) * textScale
        avoid.push({left: x - half, right: x + half, top: y - 18 * textScale, bottom: y})
        label.style.transform =
          'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-100%)'
      }
    }
    this.packetLabels.render(avoid)
  }

  private positionBubble(
    width: number,
    height: number,
    data: Snapshot,
    subject: string | undefined,
    point: THREE.Vector3,
    textScale: number,
  ) {
    this.bubbleBox = undefined
    const hide = () => {
      if (this.bubble) this.bubble.hidden = true
      return undefined
    }
    if (!subject) return hide()
    const node = data.nodes.find((entry) => entry.id === subject)
    if (!node) return hide()
    const placement = this.placements.get(node.assoc ?? subject)
    if (!placement) return hide()
    point.copy(placement.label).project(this.camera)
    const x = ((point.x + 1) * width) / 2
    const y = ((1 - point.y) * height) / 2
    if (point.z < -1 || point.z > 1 || x < 12 || x > width - 12 || y < 85 || y > height)
      return hide()
    // A few bounded terrain samples prevent a label appearing through a hill.
    for (let i = 1; i < 8; i++) {
      const t = i / 8
      point.copy(this.camera.position).lerp(placement.label, t)
      const ground = this.height(point.x, point.z)
      if (ground !== null && ground > point.y + 2) return hide()
    }
    if (!this.bubble) {
      this.bubble = document.createElement('div')
      this.bubble.className = 'station-bubble'
      this.bubble.setAttribute('role', 'group')
      this.bubble.setAttribute('aria-label', 'Station information')
      this.host.append(this.bubble)
    }
    const now = performance.now()
    if (
      this.bubbleSubject !== subject ||
      this.bubbleData !== data ||
      this.bubbleScale !== textScale ||
      this.bubbleViewportWidth !== width ||
      now - this.bubbleUpdatedAt >= 500
    ) {
      const content = stationBubbleContent(node, data, Date.now())
      const key = JSON.stringify(content)
      if (key !== this.bubbleKey) {
        this.bubbleKey = key
        const title = document.createElement('strong')
        title.textContent = content.name
        const kind = document.createElement('span')
        kind.textContent = content.kind
        const activity = document.createElement('span')
        activity.textContent = content.activity
        this.bubble.replaceChildren(title, kind, activity)
        this.bubble.hidden = false
        this.bubbleWidth = this.bubble.offsetWidth
        this.bubbleHeight = this.bubble.offsetHeight
      } else if (this.bubbleScale !== textScale || this.bubbleViewportWidth !== width) {
        this.bubble.hidden = false
        this.bubbleWidth = this.bubble.offsetWidth
        this.bubbleHeight = this.bubble.offsetHeight
      }
      this.bubbleScale = textScale
      this.bubbleViewportWidth = width
      this.bubbleSubject = subject
      this.bubbleData = data
      this.bubbleUpdatedAt = now
    }
    this.bubble.hidden = false
    if (this.bubbleWidth / 2 > Math.min(x, width - x)) return hide()
    if (this.bubbleHeight + 10 > y) return hide()
    this.bubbleBox = {
      left: x - this.bubbleWidth / 2,
      right: x + this.bubbleWidth / 2,
      top: y - 10 - this.bubbleHeight,
      bottom: y,
    }
    this.bubble.style.transform =
      'translate(' + Math.round(x) + 'px,' + Math.round(y - 10) + 'px) translate(-50%,-100%)'
    return placement.node.id
  }

  invalidateTypography() {
    // Re-measure cached bubble bounds when the local fonts finish loading.
    this.bubbleScale = 0
    this.invalidate()
  }

  pick(x: number, y: number, width: number, height: number) {
    // Actual GLB bodies, including the MQTT accessory, share their owning
    // station ID. Test the nearest intersected instance, not just its tip.
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((2 * x) / width - 1, 1 - (2 * y) / height), this.camera)
    const meshes = [...this.batchOwners.keys()]
    for (const hit of ray.intersectObjects(meshes, false)) {
      if (hit.instanceId === undefined) continue
      const owner = this.batchOwners.get(hit.object as THREE.InstancedMesh)?.[hit.instanceId]
      if (owner) return owner
    }
    let best: string | null = null
    let distance = 24 ** 2
    const point = new THREE.Vector3()
    for (const [id, placement] of this.placements) {
      if (placement.node.assoc) continue
      // Only a native marker needs a pixel hit radius; visible labels can
      // also select their station without catching arbitrary blank terrain.
      const anchors = this.markerOwners.has(id) ? [placement.tip] : []
      const label = this.labels.get(id)
      if (label && !label.hidden) anchors.push(placement.label)
      for (const anchor of anchors) {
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
      stationMarkerSize: MARKER_SIZE_PX,
      linkCount: this.visuals.size,
      linkGrowing: [...this.visuals.values()].filter((visual) => visual.reveal.value < 1).length,
      linkReveal: Math.min(1, ...[...this.visuals.values()].map((visual) => visual.reveal.value)),
      packetModels: this.packets.count,
      packetLabels: this.packetLabels.count,
      nodeReactions: this.reactions.count,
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
    this.neighborCaption?.remove()
    this.bubble?.remove()
    this.bubble = undefined
    this.bubbleData = undefined
    this.trafficTops.clear()
    this.trafficHeights.clear()
    for (const meshes of this.batches.values()) for (const mesh of meshes) mesh.dispose()
    this.cables.dispose()
    this.replay.dispose()
    this.packetLabels.dispose()
    this.observerAnchors.clear()
    this.reactions.dispose()
    this.packets.dispose()
    this.markers.geometry.dispose()
    this.markers.material.dispose()
    this.group.removeFromParent()
  }
}
