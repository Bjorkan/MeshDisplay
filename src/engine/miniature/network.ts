import * as THREE from 'three'
import type {Node, PacketHighlight, Snapshot} from '../../shared/types'
import {HistoricalReplay, replayParticipants} from './historicalReplay'
import {stationInfo} from './stationBubble'
import {InstanceSpotlight} from '../map/instanceSpotlight'
import {approachOpacity, neighborHop} from './neighborSpotlight'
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
  private readonly spotlights = new Map<THREE.InstancedMesh, InstanceSpotlight>()
  private spotlightPair: {subject: string; neighbor: string; at: number} | undefined
  private replayKeep: Set<string> | undefined
  private spotlightOpacity = 1
  private spotlightAt = 0
  private markerSpotKey = ''
  private markerWasAnimated = false
  private spotlightOwners = new Map<string, string>()
  private spotlightData: Snapshot | undefined
  private spotlightEvidence: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined
  private spotlightEvidenceKey = ''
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
  private bubbleScale = 0
  private bubbleViewportWidth = 0
  private bubbleData: Snapshot | undefined
  private bubbleUpdatedAt = -Infinity
  private bubbleSubject: string | undefined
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
    this.replay = new HistoricalReplay(this.group, host, this.invalidate)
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
    const assignments = new Map<
      string,
      {id: string; ground: THREE.Vector3; yaw: number; factor: number}[]
    >()
    this.batchOwners.clear()
    this.markerOwners.clear()
    const layout = this.presented ?? stationLayout(data.nodes)
    this.displaced = 0
    const cables: THREE.Matrix4[] = []
    const cableOwners: string[] = []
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
            if (cable) {
              cables.push(cable)
              cableOwners.push(node.id)
            }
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
    this.cables.update(cables, cableOwners)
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
        for (const mesh of meshes) this.spotlights.set(mesh, new InstanceSpotlight(mesh))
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
        const owners = positions.map(({id}) => (id.endsWith('#acc') ? id.slice(0, -4) : id))
        this.batchOwners.set(mesh, owners)
        this.spotlights.get(mesh)!.capture(owners)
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
    this.markers.geometry.setAttribute(
      'markerOpacity',
      new THREE.Float32BufferAttribute(
        markerSizes.map(() => 1),
        1,
      ),
    )
    this.markerSpotKey = ''
    this.markerWasAnimated = false
    const nearest = [...this.placements.values()]
      .filter(({node}) => !node.assoc || node.id === selectedId)
      .sort(
        (a, b) =>
          Number(b.node.id === selectedId) - Number(a.node.id === selectedId) ||
          a.ground.distanceToSquared(camera.position) - b.ground.distanceToSquared(camera.position),
      )
      .slice(0, names ? 100 : 0)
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
      visual.beam.material.opacity =
        (visual.persistent ? visual.opacity : 0.9) * this.linkSpotlight(visual.from, visual.to)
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

  private linkSpotlight(from: string, to: string) {
    // Even a live link between replay participants is not historical evidence.
    if (this.replayKeep) return this.spotlightOpacity
    const pair = this.spotlightPair
    if (!pair) return 1
    const a = this.spotlightOwners.get(from) ?? from
    const b = this.spotlightOwners.get(to) ?? to
    return (a === pair.subject && b === pair.neighbor) ||
      (b === pair.subject && a === pair.neighbor)
      ? 1
      : this.spotlightOpacity
  }

  private clearSpotlightEvidence() {
    this.spotlightEvidence?.removeFromParent()
    this.spotlightEvidence?.geometry.dispose()
    this.spotlightEvidence?.material.dispose()
    this.spotlightEvidence = undefined
    this.spotlightEvidenceKey = ''
  }

  /** If the observed neighbor is not currently carrying a live beam,
   * show its actual scoped historical quality evidence as a static arc. */
  private updateSpotlightEvidence(data: Snapshot) {
    const pair = this.spotlightPair
    if (!pair) {
      if (this.spotlightEvidence) this.clearSpotlightEvidence()
      return
    }
    const matches = (from: string, to: string) => {
      const a = this.spotlightOwners.get(from) ?? from
      const b = this.spotlightOwners.get(to) ?? to
      return (
        (a === pair.subject && b === pair.neighbor) || (a === pair.neighbor && b === pair.subject)
      )
    }
    if ([...this.visuals.values()].some((v) => matches(v.from, v.to))) {
      if (this.spotlightEvidence) this.clearSpotlightEvidence()
      return
    }
    const evidence = [...(data.qualityLinks ?? []), ...(data.links ?? [])]
      .filter((link) => matches(link.from, link.to))
      .sort((a, b) => (b.quality?.lastSeen ?? b.time) - (a.quality?.lastSeen ?? a.time))[0]
    const from = this.placements.get(pair.subject)?.tip
    const to = this.placements.get(pair.neighbor)?.tip
    const curve = evidence && packetCurve(from, to)
    if (!evidence || !curve) {
      if (this.spotlightEvidence) this.clearSpotlightEvidence()
      return
    }
    const key = [
      pair.subject,
      pair.neighbor,
      ...curve.v0.toArray(),
      ...curve.v2.toArray(),
      evidence.quality?.snr,
    ].join(':')
    if (key !== this.spotlightEvidenceKey) {
      this.clearSpotlightEvidence()
      const width = linkHalfWidthLimit(curve.v0.distanceTo(curve.v2))
      const material = retroLinkMaterial(this.viewportHeight, width)
      material.color.set(qualityColor(evidence.quality?.snr))
      this.spotlightEvidence = new THREE.Mesh(retroLinkGeometry(curve, width), material)
      this.spotlightEvidenceKey = key
      this.group.add(this.spotlightEvidence)
    }
    this.spotlightEvidence!.material.opacity = 0.8 * (1 - this.spotlightOpacity)
  }

  private applySpotlight(
    data: Snapshot,
    subject?: string,
    neighbor?: string,
    replay?: PacketHighlight,
  ) {
    const now = performance.now()
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (this.spotlightData !== data) {
      this.spotlightData = data
      this.spotlightOwners = new Map(data.nodes.map((node) => [node.id, node.assoc ?? node.id]))
    }
    if (replay) {
      this.replayKeep = replayParticipants(replay, data.nodes)
      this.spotlightPair = undefined
    }
    const a = subject && this.spotlightOwners.get(subject)
    const b = neighbor && this.spotlightOwners.get(neighbor)
    const active = !replay && !!a && !!b && a !== b
    if (active) this.replayKeep = undefined
    if (active && (this.spotlightPair?.subject !== a || this.spotlightPair?.neighbor !== b))
      this.spotlightPair = {subject: a, neighbor: b, at: now}
    const target = active || replay ? 0 : 1
    // The historical route starts in isolation, not overlaid on live traffic.
    this.spotlightOpacity =
      reduced || replay
        ? target
        : approachOpacity(this.spotlightOpacity, target, now - this.spotlightAt)
    this.spotlightAt = now
    if (!active && !replay && this.spotlightOpacity === 1) {
      this.spotlightPair = undefined
      this.replayKeep = undefined
    }
    const pair = this.spotlightPair
    const keep = this.replayKeep ?? new Set(pair ? [pair.subject, pair.neighbor] : [])
    const pose = active && pair && !reduced ? neighborHop(now - pair.at) : undefined
    const placement = pair && this.placements.get(pair.neighbor)
    let jump: {id: string; matrix: THREE.Matrix4} | undefined
    let lift = 0
    if (pair && pose?.active && placement) {
      const p = placement.ground
      lift = Math.min(50, Math.max(12, (placement.tip.y - p.y) * 0.35)) * pose.lift
      const matrix = new THREE.Matrix4()
        .makeTranslation(p.x, p.y + lift, p.z)
        .multiply(new THREE.Matrix4().makeRotationY(pose.turn))
        .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z))
      jump = {id: pair.neighbor, matrix}
    }
    for (const mesh of this.batchOwners.keys())
      this.spotlights.get(mesh)!.apply(keep, this.spotlightOpacity, jump)
    this.cables.spotlight(keep, this.spotlightOpacity, jump)
    const key = this.spotlightOpacity + ':' + [...keep].join(',')
    const opacity = this.markers.geometry.getAttribute('markerOpacity')
    const positions = this.markers.geometry.getAttribute('position')
    if (opacity && positions && (key !== this.markerSpotKey || jump || this.markerWasAnimated)) {
      let i = 0
      for (const id of this.markerOwners) {
        const marker = this.placements.get(id)
        opacity.setX(i, keep.has(id) ? 1 : this.spotlightOpacity)
        if (marker)
          positions.setXYZ(
            i,
            marker.tip.x,
            marker.tip.y + (jump?.id === id ? lift : 0),
            marker.tip.z,
          )
        i++
      }
      opacity.needsUpdate = true
      positions.needsUpdate = true
      this.markerSpotKey = key
      this.markerWasAnimated = !!jump
    }
    if (this.spotlightOpacity !== target || (active && pair && !reduced && now - pair.at < 1100))
      this.invalidate()
  }

  prepareFrame(
    height: number,
    data: Snapshot,
    enabled: boolean,
    settings: PacketPresentation,
    quality: Quality,
    subject?: string,
    textScale = 1,
    neighborId?: string,
    replay?: PacketHighlight,
  ) {
    this.applySpotlight(data, subject, neighborId, replay)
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
      enabled && !replay && settings.packetNames !== false,
      quality,
      subject,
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
      (event) => !replay && this.linkSpotlight(event.from, event.to) > 0.5,
    )
    this.pathsDirty = false
    this.updateSpotlightEvidence(data)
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
      visual.beam.material.opacity =
        (visual.persistent ? visual.opacity : 0.9) * this.linkSpotlight(visual.from, visual.to)
      visual.reveal.value = advanceGrowth(visual.growth, this.packets.linkProgress(key), now)
      growing ||=
        visual.reveal.value < 1 || (!visual.persistent && wallNow >= visual.time + LINK_WINDOW_MS)
    }
    const reacting = this.reactions.render(
      now,
      enabled &&
        !replay &&
        settings.packetDisplay !== 'off' &&
        settings.nodeReactions !== false &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches,
      quality,
      this.camera,
      height,
      (id) => {
        const owner = this.spotlightOwners.get(id) ?? id
        if (
          this.spotlightPair &&
          this.spotlightOpacity < 0.5 &&
          owner !== this.spotlightPair.subject &&
          owner !== this.spotlightPair.neighbor
        )
          return undefined
        return this.observerAnchors.get(id) ?? this.placements.get(id)?.tip
      },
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

  private chatPanel: HTMLDivElement | undefined
  private chatKey = ''
  private chatExpiry: ReturnType<typeof setTimeout> | undefined

  private positionChat(data: Snapshot, enabled: boolean, avoid: ScreenBox[]) {
    clearTimeout(this.chatExpiry)
    const messages = enabled
      ? (data.publicMessages ?? [])
          .filter((m) => Date.now() - m.firstHeard >= 0 && Date.now() - m.firstHeard < 60000)
          .sort((a, b) => a.firstHeard - b.firstHeard)
      : []
    if (!messages.length) {
      if (this.chatPanel) this.chatPanel.hidden = true
      return
    }
    if (!this.chatPanel) {
      this.chatPanel = document.createElement('div')
      this.chatPanel.className = 'public-chat-panel'
      this.chatPanel.setAttribute('aria-label', 'Public chat, last 60 seconds')
      this.host.append(this.chatPanel)
    }
    const key = JSON.stringify(messages)
    if (key !== this.chatKey) {
      this.chatKey = key
      const title = document.createElement('h3')
      title.textContent = '#Public · Last 60s'
      const list = document.createElement('div')
      list.className = 'public-chat-list'
      for (const message of messages) {
        const row = document.createElement('article')
        const header = document.createElement('strong')
        header.textContent =
          (message.sender ?? 'Unknown sender') +
          ' · ' +
          new Date(message.firstHeard).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        const body = document.createElement('p')
        body.textContent = message.preview
        row.append(header, body)
        list.append(row)
      }
      this.chatPanel.replaceChildren(title, list)
      list.scrollTop = list.scrollHeight
    }
    this.chatPanel.hidden = false
    this.chatExpiry = setTimeout(
      this.invalidate,
      Math.max(1, messages[0].firstHeard + 60000 - Date.now()),
    )
    const r = this.chatPanel.getBoundingClientRect(),
      h = this.host.getBoundingClientRect()
    avoid.push({
      left: r.left - h.left,
      right: r.right - h.left,
      top: r.top - h.top,
      bottom: r.bottom - h.top,
    })
  }

  positionLabels(
    width: number,
    height: number,
    data: Snapshot,
    subject?: string,
    textScale = 1,
    neighborId?: string,
    presenting = false,
    chatEnabled = false,
  ) {
    const bubbleId = this.positionBubble(width, data, subject, textScale, neighborId)
    const avoid: ScreenBox[] = this.bubbleBox ? [this.bubbleBox] : []
    this.positionChat(data, chatEnabled && !subject && !neighborId && !this.replayKeep, avoid)
    const overlaps = (a: ScreenBox, b: ScreenBox) =>
      a.left < b.right + 8 && a.right + 8 > b.left && a.top < b.bottom + 5 && a.bottom + 5 > b.top
    const active = new Set((data.trafficEvents ?? []).flatMap((event) => [event.from, event.to]))
    const candidates = [...this.labels].sort(
      ([a], [b]) =>
        Number(b === neighborId) - Number(a === neighborId) ||
        Number(active.has(b)) - Number(active.has(a)) ||
        (this.placements.get(a)?.ground.distanceToSquared(this.camera.position) ?? Infinity) -
          (this.placements.get(b)?.ground.distanceToSquared(this.camera.position) ?? Infinity),
    )
    const point = new THREE.Vector3()
    const ray = new THREE.Vector3()
    const budget = this.replayKeep ? 12 : neighborId ? 1 : presenting ? (subject ? 2 : 5) : 12
    let count = 0
    for (const [id, label] of candidates) {
      const placement = this.placements.get(id)
      if (
        !placement ||
        count >= budget ||
        id === bubbleId ||
        (neighborId && id !== neighborId) ||
        (this.replayKeep && !this.replayKeep.has(placement.node.assoc ?? id))
      ) {
        label.hidden = true
        continue
      }
      point.copy(placement.label).project(this.camera)
      const x = ((point.x + 1) * width) / 2
      const y = ((1 - point.y) * height) / 2
      // Measure the full pixel-font label, including glyphs and padding.
      // Hidden labels are measured before painting; collision rejection
      // hides the entire label rather than truncating its name.
      label.hidden = false
      const half = label.offsetWidth / 2
      const box = {left: x - half, right: x + half, top: y - label.offsetHeight, bottom: y}
      let visible =
        point.z >= -1 &&
        point.z <= 1 &&
        box.left >= 8 &&
        box.right <= width - 8 &&
        box.top >= (presenting ? 8 : 64) &&
        box.bottom <= height - (presenting ? 8 : 68) &&
        !avoid.some((other) => overlaps(box, other))
      if (visible) {
        // Avoid floating names of stations hidden behind a ridge.
        for (let i = 1; i < 9; i++) {
          ray.copy(placement.tip).lerp(this.camera.position, i / 9)
          const ground = this.height(ray.x, ray.z)
          if (ground !== null && ground > ray.y + 2) {
            visible = false
            break
          }
        }
      }
      label.hidden = !visible
      label.style.opacity = String(
        this.spotlightPair &&
          id !== this.spotlightPair.subject &&
          id !== this.spotlightPair.neighbor
          ? this.spotlightOpacity
          : 1,
      )
      if (visible) {
        count++
        avoid.push(box)
        label.style.transform =
          'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-100%)'
      }
    }
    this.packetLabels.render(avoid)
  }

  private positionBubble(
    width: number,
    data: Snapshot,
    subject: string | undefined,
    textScale: number,
    neighborId?: string,
  ) {
    this.bubbleBox = undefined
    const node = data.nodes.find((entry) => entry.id === subject)
    if (!node) {
      if (this.bubble) this.bubble.hidden = true
      return undefined
    }
    if (!this.bubble) {
      this.bubble = document.createElement('div')
      this.bubble.className = 'station-bubble station-info-panel'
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
      this.bubble.dataset.neighbor !== (neighborId ?? '') ||
      now - this.bubbleUpdatedAt >= 500
    ) {
      const content = stationInfo(node, data, Date.now(), neighborId)
      const key = JSON.stringify(content)
      if (key !== this.bubbleKey) {
        this.bubbleKey = key
        const title = document.createElement('strong')
        title.textContent = content.name
        const kind = document.createElement('span')
        kind.className = 'station-info-kind'
        kind.textContent = content.kind
        const section = (heading: string, rows: [string, string][]) => {
          const group = document.createElement('section')
          const h = document.createElement('h3')
          h.textContent = heading
          const list = document.createElement('dl')
          for (const [label, value] of rows) {
            const dt = document.createElement('dt')
            dt.textContent = label
            const dd = document.createElement('dd')
            dd.textContent = value
            list.append(dt, dd)
          }
          group.append(h, list)
          return group
        }
        const items: HTMLElement[] = [kind, title]
        if (content.neighbor)
          items.push(section('Looking toward · ' + content.neighbor.name, content.neighbor.rows))
        items.push(section('Network activity', content.rows))
        if (content.mesh.length) items.push(section('Beacon · MeshMapper', content.mesh))
        this.bubble.replaceChildren(...items)
      }
      this.bubbleSubject = subject
      this.bubbleData = data
      this.bubbleScale = textScale
      this.bubbleViewportWidth = width
      this.bubble.dataset.neighbor = neighborId ?? ''
      this.bubbleUpdatedAt = now
    }
    this.bubble.hidden = false
    const rect = this.bubble.getBoundingClientRect()
    const host = this.host.getBoundingClientRect()
    this.bubbleBox = {
      left: rect.left - host.left,
      right: rect.right - host.left,
      top: rect.top - host.top,
      bottom: rect.bottom - host.top,
    }
    return node.assoc ?? node.id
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
    this.bubble?.remove()
    this.bubble = undefined
    this.bubbleData = undefined
    this.trafficTops.clear()
    this.trafficHeights.clear()
    for (const spotlight of this.spotlights.values()) spotlight.dispose()
    this.spotlights.clear()
    this.clearSpotlightEvidence()
    for (const meshes of this.batches.values()) for (const mesh of meshes) mesh.dispose()
    this.cables.dispose()
    this.replay.dispose()
    clearTimeout(this.chatExpiry)
    this.chatPanel?.remove()
    this.packetLabels.dispose()
    this.observerAnchors.clear()
    this.reactions.dispose()
    this.packets.dispose()
    this.markers.geometry.dispose()
    this.markers.material.dispose()
    this.group.removeFromParent()
  }
}
