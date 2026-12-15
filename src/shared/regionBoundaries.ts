import {z} from 'zod'
const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
const ring = z.array(position).min(4)
const polygon = z.array(ring).min(1)
export const boundaryGeometrySchema = z.discriminatedUnion('type', [
  z.object({type: z.literal('Polygon'), coordinates: polygon}),
  z.object({type: z.literal('MultiPolygon'), coordinates: z.array(polygon).min(1)}),
])
export const regionBoundarySchema = z.object({
  iata: z.string().regex(/^[A-Z0-9]{3}$/),
  geometry: boundaryGeometrySchema,
})
export type RegionBoundary = z.infer<typeof regionBoundarySchema>
type Position = [number, number]
type Location = {lon: number | null; lat: number | null}
export function polygons(b: RegionBoundary): Position[][][] {
  return b.geometry.type === 'Polygon' ? [b.geometry.coordinates] : b.geometry.coordinates
}
const EPS = 1e-10
function mercator(lon: number, lat: number): Position {
  return [
    lon,
    (Math.asinh(Math.tan((Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI) / 180)) *
      180) /
      Math.PI,
  ]
}
const cache = new WeakMap<RegionBoundary, Position[][][]>()
function projected(b: RegionBoundary) {
  let result = cache.get(b)
  if (!result) {
    result = polygons(b).map((p) => p.map((r) => r.map(([x, y]) => mercator(x, y))))
    cache.set(b, result)
  }
  return result
}
function inRing(r: Position[], p: Position): number {
  let inside = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[j],
      b = r[i]
    const dx = b[0] - a[0],
      dy = b[1] - a[1]
    const length = Math.hypot(dx, dy)
    if (
      length > EPS &&
      Math.abs(dx * (p[1] - a[1]) - dy * (p[0] - a[0])) <= EPS * length &&
      p[0] >= Math.min(a[0], b[0]) - EPS &&
      p[0] <= Math.max(a[0], b[0]) + EPS &&
      p[1] >= Math.min(a[1], b[1]) - EPS &&
      p[1] <= Math.max(a[1], b[1]) + EPS
    )
      return 2
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < a[0] + ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1])
    )
      inside = !inside
  }
  return inside ? 1 : 0
}
function contains(p: Position, ps: Position[][][]) {
  return ps.some(
    ([shell, ...holes]) => inRing(shell, p) !== 0 && !holes.some((hole) => inRing(hole, p) === 1),
  )
}
function point(p: Location) {
  return p.lon != null && p.lat != null && Number.isFinite(p.lon) && Number.isFinite(p.lat)
    ? mercator(p.lon, p.lat)
    : undefined
}
export function insideBoundaries(bs: readonly RegionBoundary[], p: Location) {
  const pos = point(p)
  return !!pos && contains(pos, bs.flatMap(projected))
}
/** Split straight projected legs at polygon intersections. Suppress legs
 * that leave the polygon union rather than inventing a truncated RF path. */
export function segmentInsideBoundaries(
  bs: readonly RegionBoundary[],
  from: Location,
  to: Location,
) {
  const a = point(from),
    b = point(to)
  if (!a || !b) return false
  const ps = bs.flatMap(projected)
  if (!contains(a, ps) || !contains(b, ps)) return false
  const dx = b[0] - a[0],
    dy = b[1] - a[1]
  const cuts = [0, 1]
  for (const poly of ps)
    for (const ring of poly)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const c = ring[j],
          d = ring[i]
        if (
          Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
          Math.min(c[0], d[0]) > Math.max(a[0], b[0]) ||
          Math.max(c[1], d[1]) < Math.min(a[1], b[1]) ||
          Math.min(c[1], d[1]) > Math.max(a[1], b[1])
        )
          continue
        const ex = d[0] - c[0],
          ey = d[1] - c[1],
          cross = dx * ey - dy * ex
        if (Math.abs(cross) < EPS * EPS) continue
        const cx = c[0] - a[0],
          cy = c[1] - a[1]
        const t = (cx * ey - cy * ex) / cross,
          u = (cx * dy - cy * dx) / cross
        if (t > 0 && t < 1 && u >= -EPS && u <= 1 + EPS) cuts.push(t)
      }
  cuts.sort((x, y) => x - y)
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] < EPS) continue
    const t = (cuts[i] + cuts[i - 1]) / 2
    if (!contains([a[0] + dx * t, a[1] + dy * t], ps)) return false
  }
  return true
}
export function boundaryLegFilter(
  bs: readonly RegionBoundary[],
  nodes: (Location & {id: string})[],
  fallback: readonly string[] = [],
) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const unrestricted = new Set(fallback)
  const memo = new Map<string, boolean>()
  return (from: string, to: string) => {
    const a = byId.get(from),
      b = byId.get(to)
    if (!a || !b) return false
    if (!bs.length || unrestricted.has(from) || unrestricted.has(to)) return true
    const key = [from, to].sort().join('>')
    const old = memo.get(key)
    if (old !== undefined) return old
    const allowed = segmentInsideBoundaries(bs, a, b)
    memo.set(key, allowed)
    return allowed
  }
}
