import * as THREE from 'three'
import type {Node, Snapshot} from '../../shared/types'
import {LINK_WINDOW_MS} from '../../shared/api'
import {
  familyForKind,
  hasObserverAccessory,
  accessoryOffsetM,
  labelHeightM,
  stationScale,
  STATION_WORLD_HEIGHT_M,
  tipHeightM,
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

type Placement = {node: Node; ground: THREE.Vector3; tip: THREE.Vector3; label: THREE.Vector3}
type LinkVisual = {
  line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>
  curve: THREE.QuadraticBezierCurve3
  time: number
}
const MAX = 500
const colors = {observer: '#66efff', room: '#ffc471', repeater: '#a8ffae'} as Record<string, string>

/** Station geometry uses the same low-LOD GLBs and fixed heights as the
 * native renderer. The prototype deliberately never loads LOD0 or LOD1. */
export class MiniatureNetwork {
  private readonly group = new THREE.Group()
  private readonly markers = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({size: 8, sizeAttenuation: false, vertexColors: true}),
  )
  private readonly pulse = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({size: 7, sizeAttenuation: false, color: '#ffffff'}),
  )
  private readonly assets = new Map<StationModelFamily, StationAsset>()
  private readonly requested = new Set<StationModelFamily>()
  private readonly batches = new Map<StationModelFamily, THREE.InstancedMesh[]>()
  private readonly placements = new Map<string, Placement>()
  private readonly visuals = new Map<string, LinkVisual>()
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
    this.group.add(this.markers, this.pulse)
    scene.add(this.group)
    this.markers.frustumCulled = false
    this.pulse.frustumCulled = false
  }

  private asset(family: StationModelFamily) {
    if (!this.requested.has(family)) {
      this.requested.add(family)
      void loadStationAsset(family, 2)
        .then((asset) => {
          if (this.disposed) return
          this.assets.set(family, asset)
          this.assetReady()
        })
        .catch(() => {
          // Marker fallback remains visible on asset failure.
        })
    }
    return this.assets.get(family)
  }

  update(data: Snapshot, selectedId: string | undefined, names: boolean, traffic: boolean) {
    if (this.disposed) return
    this.selectedId = selectedId
    this.placements.clear()
    const markerPositions: number[] = []
    const markerColors: number[] = []
    const assignments = new Map<StationModelFamily, THREE.Vector3[]>()
    const camera = this.camera
    const focal = this.host.clientHeight / (2 * Math.tan((camera.fov * Math.PI) / 360))
    const direction = camera.getWorldDirection(new THREE.Vector3())
    const assign = (family: StationModelFamily, ground: THREE.Vector3) => {
      const depth = ground.clone().sub(camera.position).dot(direction)
      if (depth <= 0 || (STATION_WORLD_HEIGHT_M[family] * focal) / depth < 8) return false
      const projected = ground.clone().project(camera)
      if (Math.abs(projected.x) > 1.2 || Math.abs(projected.y) > 1.2) return false
      if (!this.asset(family)) return false
      const points = assignments.get(family) ?? []
      if (points.length >= MAX) return false
      points.push(ground)
      assignments.set(family, points)
      return true
    }
    this.count = 0
    for (const node of data.nodes.slice(0, MAX)) {
      if (
        node.lon == null ||
        node.lat == null ||
        !Number.isFinite(node.lon) ||
        !Number.isFinite(node.lat)
      )
        continue
      const [x, z] = local(this.frame, node.lon, node.lat)
      const y = this.height(x, z)
      if (y === null) continue
      const family = familyForKind(node.kind)
      const ground = new THREE.Vector3(x, y, z)
      const associated = node.kind === 'observer' && !!node.assoc
      const modelled = !associated && !!family && assign(family, ground)
      if (modelled) this.count++
      this.placements.set(node.id, {
        node,
        ground,
        tip: ground.clone().add(new THREE.Vector3(0, tipHeightM(family), 0)),
        label: ground.clone().add(new THREE.Vector3(0, labelHeightM(modelled ? family : null), 0)),
      })
      if (!associated && (!modelled || !names)) {
        markerPositions.push(x, y + 3, z)
        const color = new THREE.Color(
          node.id === selectedId ? '#fff5a8' : (colors[node.kind] ?? '#b8e3cc'),
        )
        markerColors.push(color.r, color.g, color.b)
      }
      if (family && hasObserverAccessory(node)) {
        const east = x + accessoryOffsetM(family) * stationScale(family)
        const altitude = this.height(east, z)
        if (altitude !== null) assign('observer', new THREE.Vector3(east, altitude, z))
      }
    }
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
        for (const [index, ground] of positions.entries())
          writeInstanceTransform(
            mesh,
            index,
            ground,
            stationScale(family),
            asset.primitives[i].matrix,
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

  private updateLinks(data: Snapshot, enabled: boolean) {
    const keep = new Set<string>()
    const now = Date.now()
    for (const link of enabled ? data.links.slice(0, 20) : []) {
      const a = this.placements.get(link.from)?.tip
      const b = this.placements.get(link.to)?.tip
      if (!a || !b || a.equals(b) || now - link.time >= LINK_WINDOW_MS) continue
      const key = link.from + '>' + link.to
      if (keep.has(key)) continue
      keep.add(key)
      let visual = this.visuals.get(key)
      if (visual && (!visual.curve.v0.equals(a) || !visual.curve.v2.equals(b))) {
        this.removeLink(key, visual)
        visual = undefined
      }
      if (!visual) {
        const mid = a.clone().lerp(b, 0.5)
        mid.y += Math.max(60, a.distanceTo(b) * 0.2)
        const curve = new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone())
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(curve.getPoints(12)),
          new THREE.LineBasicMaterial({transparent: true, depthWrite: false}),
        )
        visual = {line, curve, time: link.time}
        this.group.add(line)
        this.visuals.set(key, visual)
      }
      visual.time = link.time
      visual.line.material.color.set(link.confidence === 'direct-advert' ? '#70e9ff' : '#ffd084')
    }
    for (const [key, visual] of this.visuals) if (!keep.has(key)) this.removeLink(key, visual)
    this.animate()
  }

  private removeLink(key: string, visual: LinkVisual) {
    visual.line.removeFromParent()
    visual.line.geometry.dispose()
    visual.line.material.dispose()
    this.visuals.delete(key)
  }

  private animate = () => {
    clearTimeout(this.timer)
    if (this.disposed) return
    const now = Date.now()
    const pulses: number[] = []
    for (const [key, visual] of this.visuals) {
      const age = Math.max(0, now - visual.time)
      if (age >= LINK_WINDOW_MS) {
        this.removeLink(key, visual)
        continue
      }
      visual.line.material.opacity = 0.9 * (1 - age / LINK_WINDOW_MS)
      if (age < 3500 && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        pulses.push(...visual.curve.getPoint(age / 3500).toArray())
    }
    this.pulse.geometry.dispose()
    this.pulse.geometry = new THREE.BufferGeometry()
    this.pulse.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pulses, 3))
    if (this.visuals.size) this.timer = setTimeout(this.animate, pulses.length ? 33 : 250)
    this.invalidate()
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
      stationMarkers: this.markers.geometry.getAttribute('position')?.count ?? 0,
      linkCount: this.visuals.size,
    }
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.timer)
    for (const [key, visual] of this.visuals) this.removeLink(key, visual)
    for (const label of this.labels.values()) label.remove()
    this.labels.clear()
    for (const meshes of this.batches.values()) for (const mesh of meshes) mesh.dispose()
    this.markers.geometry.dispose()
    this.markers.material.dispose()
    this.pulse.geometry.dispose()
    this.pulse.material.dispose()
    this.group.removeFromParent()
  }
}
