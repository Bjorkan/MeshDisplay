/**
 * Label priority and screen-space collision (PR7).
 *
 * Pure helpers so the layout stays unit-testable; the render loop in
 * Labels.tsx applies them per frame without DOM measurement (fixed label
 * footprint estimate, no layout reads in the hot path).
 */

export type LabelPriority = 0 | 1 | 2 | 3

/** Selected first, related second, recently active third, rest last. */
export function labelPriority(
  id: string,
  selectedId: string | undefined,
  relatedIds: ReadonlySet<string>,
  activeIds: ReadonlySet<string>,
): LabelPriority {
  if (selectedId !== undefined && id === selectedId) return 0
  if (relatedIds.has(id)) return 1
  if (activeIds.has(id)) return 2
  return 3
}

/** Estimated on-screen footprint of one label chip (CSS px). */
export const LABEL_W = 132
export const LABEL_H = 30
/** Off-screen chips share the same estimate. */
export const EDGE_W = 120
export const EDGE_H = 30

export type PlacedLabel = {
  id: string
  /** CSS px from the viewport top-left (anchor at label bottom-centre). */
  x: number
  y: number
  priority: LabelPriority
}

/**
 * Greedy cell-occupancy layout with hysteresis: sort by priority, keep the
 * previously visible on ties so labels never blink while the camera moves.
 * `prevVisible` is last frame's visible set. Returns the accepted ids.
 */
export function layoutLabels(
  items: PlacedLabel[],
  prevVisible: ReadonlySet<string>,
  maxLabels: number,
  viewportW: number,
  viewportH: number,
): Set<string> {
  const cell = 8
  const occupied = new Set<string>()
  const accepted = new Set<string>()
  const ordered = [...items].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority
    const av = prevVisible.has(a.id) ? 0 : 1
    const bv = prevVisible.has(b.id) ? 0 : 1
    if (av !== bv) return av - bv
    return a.id < b.id ? -1 : 1
  })
  for (const item of ordered) {
    if (accepted.size >= maxLabels) break
    if (item.x < -LABEL_W || item.x > viewportW + LABEL_W) continue
    if (item.y < -LABEL_H || item.y > viewportH + LABEL_H) continue
    const cx0 = Math.floor((item.x - LABEL_W / 2) / cell)
    const cx1 = Math.floor((item.x + LABEL_W / 2) / cell)
    const cy0 = Math.floor((item.y - LABEL_H) / cell)
    const cy1 = Math.floor(item.y / cell)
    let clash = false
    for (let cx = cx0; cx <= cx1 && !clash; cx++)
      for (let cy = cy0; cy <= cy1 && !clash; cy++) {
        const key = `${cx}:${cy}`
        if (occupied.has(key)) clash = true
      }
    if (clash) continue
    for (let cx = cx0; cx <= cx1; cx++)
      for (let cy = cy0; cy <= cy1; cy++) occupied.add(`${cx}:${cy}`)
    accepted.add(item.id)
  }
  return accepted
}

/** Human display distance: km default, whole numbers below 10 km. */
export function formatDistanceKm(meters: number): string {
  const km = meters / 1000
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`
}
