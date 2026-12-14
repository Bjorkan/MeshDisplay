type Bounds = {left: number; top: number; right: number; bottom: number}

export type LabelCandidate = Bounds & {id: string; priority: number}

/** Select non-overlapping labels in screen space, independent of input order. */
export function visibleLabels(candidates: LabelCandidate[], viewport: Bounds, gap = 4) {
  const accepted: LabelCandidate[] = []
  const ordered = [...candidates].sort(
    (a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
  for (const candidate of ordered) {
    if (
      candidate.right <= viewport.left ||
      candidate.left >= viewport.right ||
      candidate.bottom <= viewport.top ||
      candidate.top >= viewport.bottom
    )
      continue
    if (
      accepted.some(
        (other) =>
          candidate.left < other.right + gap &&
          candidate.right + gap > other.left &&
          candidate.top < other.bottom + gap &&
          candidate.bottom + gap > other.top,
      )
    )
      continue
    accepted.push(candidate)
  }
  return new Set(accepted.map((candidate) => candidate.id))
}
