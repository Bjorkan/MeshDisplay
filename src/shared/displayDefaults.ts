/** Scale world text by the CSS viewport, not by device pixel ratio,
 * mode or a stored preference. The short edge keeps phones readable in
 * either orientation and full-screen HD/4K displays scale naturally. */
export function worldTextScale(width: number, height: number): 1 | 1.5 | 2 {
  const edge = Math.min(width, height)
  return edge >= 1800 ? 2 : edge >= 1000 ? 1.5 : 1
}

export const PRESENTATION_IDLE_MS = 120000
