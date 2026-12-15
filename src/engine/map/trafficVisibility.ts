import * as THREE from 'three'
import type {Link, Snapshot} from '../../shared/types'
import {LINK_WINDOW_MS} from '../../shared/api'
import {packetCurve} from './packetTraffic'

export type TrafficCandidate = {
  link: Link
  key: string
  curve: THREE.QuadraticBezierCurve3
}

/** Use cached real terrain first. If a distant DEM tile was never loaded,
 * the visible area's reference height is a provisional *traffic-only*
 * anchor. Never use this to place a station sculpture or change RF data. */
export function trafficAnchorHeight(
  sampled: number | null,
  cached: number | undefined,
  reference: number | null,
): number | undefined {
  for (const height of [sampled, cached, reference])
    if (height != null && Number.isFinite(height)) return height
  return undefined
}

export function trafficFrustum(camera: THREE.Camera) {
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  )
}

/** A quadratic Bezier lies within its three control points' bounding box.
 * Conservative visibility: crossing arcs must survive even if neither
 * endpoint is in the viewport. The GPU clips the actual geometry. */
export function curveMayBeVisible(curve: THREE.QuadraticBezierCurve3, frustum: THREE.Frustum) {
  const box = new THREE.Box3().setFromPoints([curve.v0, curve.v1, curve.v2])
  // Small margin for the beam and near-edge packet glyphs.
  box.expandByScalar(8)
  return frustum.intersectsBox(box)
}

/** Budget visible links, not invisible endpoints. Recent packet legs take
 * precedence over static history, while preserving the original direction. */
export function visibleTrafficCandidates(
  data: Snapshot,
  now: number,
  resolve: (id: string) => THREE.Vector3 | undefined,
  visible: (curve: THREE.QuadraticBezierCurve3, link: Link) => boolean,
  limit: number,
  latestDirectionOnly = false,
): TrafficCandidate[] {
  const active = new Set((data.trafficEvents ?? []).map((event) => event.from + '>' + event.to))
  const candidates: TrafficCandidate[] = []
  const seen = new Set<string>()
  const links = latestDirectionOnly ? [...data.links].sort((a, b) => b.time - a.time) : data.links
  for (const link of links) {
    if (!link.persistent && now - link.time >= LINK_WINDOW_MS) continue
    const key = link.from + '>' + link.to
    const pair = latestDirectionOnly ? [link.from, link.to].sort().join('>') : key
    if (seen.has(pair)) continue
    const curve = packetCurve(resolve(link.from), resolve(link.to))
    if (!curve || !visible(curve, link)) continue
    seen.add(pair)
    candidates.push({key, link, curve})
  }
  candidates.sort(
    (a, b) => Number(active.has(b.key)) - Number(active.has(a.key)) || b.link.time - a.link.time,
  )
  return candidates.slice(0, limit)
}
