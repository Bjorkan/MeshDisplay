export const SPOTLIGHT_FADE_MS = 450
export const SPOTLIGHT_HOP_MS = 950

/** One restrained jump and complete turn; exactly returns to the authored pose. */
export function neighborHop(elapsed: number) {
  const t = Math.max(0, Math.min(1, (elapsed - 100) / SPOTLIGHT_HOP_MS))
  return {
    lift: t === 0 || t === 1 ? 0 : Math.sin(Math.PI * t),
    turn: 2 * Math.PI * t * t * (3 - 2 * t),
    active: elapsed >= 100 && t < 1,
  }
}

export function approachOpacity(current: number, target: number, dt: number) {
  const step = Math.max(0, Math.min(100, dt)) / SPOTLIGHT_FADE_MS
  return target < current ? Math.max(target, current - step) : Math.min(target, current + step)
}
