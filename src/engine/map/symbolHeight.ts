/** Illustrative mast height in metres, not a measured antenna height.
 * MapLibre zoom 0 uses a 512 px world. Bound both overview and close-up LOD.
 */
export function symbolHeight(zoom: number, latitude: number): number {
  const pixels = Math.max(36, Math.min(68, 68 - (zoom - 9) * 5))
  const metres = (pixels * 78271.515 * Math.cos((latitude * Math.PI) / 180)) / 2 ** zoom
  return Math.max(28, Math.min(4000, metres))
}
