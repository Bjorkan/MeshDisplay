/** Frame requests are demand-driven; a slow opacity fade needs no 60 Hz loop. */
export function trafficFrameDelay(
  times: readonly number[],
  now: number,
  dirty: boolean,
  reducedMotion: boolean,
  lifetime: number,
  pulseWindow: number,
): number | false {
  if (!reducedMotion && times.some((time) => now >= time && now - time < pulseWindow)) {
    return 33
  }
  if (dirty) return 100
  return times.some((time) => now - time < lifetime) ? 250 : false
}
