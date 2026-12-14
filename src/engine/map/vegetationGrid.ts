type Position = number[]
type Polygon = Position[][]
type Area = {type: 'Polygon'; coordinates: Polygon} | {type: 'MultiPolygon'; coordinates: Polygon[]}

function insideRing(lon: number, lat: number, ring: Position[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i]!
    const [bx, by] = ring[j]!
    if (
      (ay! > lat) !== (by! > lat) &&
      lon < ((bx! - ax!) * (lat - ay!)) / (by! - ay!) + ax!
    )
      inside = !inside
  }
  return inside
}

export function insideArea(lon: number, lat: number, area: Area): boolean {
  const polygons = area.type === 'Polygon' ? [area.coordinates] : area.coordinates
  return polygons.some(
    ([outer, ...holes]) =>
      !!outer &&
      insideRing(lon, lat, outer) &&
      !holes.some((hole) => insideRing(lon, lat, hole)),
  )
}

/** Stable geographic lattice. Trees are illustrative samples of mapped forest, not inventoried trees. */
export function treeCandidates(lon: number, lat: number) {
  const latStep = 70 / 111320
  const lonStep = latStep / Math.cos((60 * Math.PI) / 180)
  const x = Math.round(lon / lonStep)
  const y = Math.round(lat / latStep)
  const cells = []
  for (let dy = -9; dy <= 9; dy++) {
    for (let dx = -9; dx <= 9; dx++) {
      const col = x + dx
      const row = y + dy
      const seed = ((Math.imul(col, 73856093) ^ Math.imul(row, 19349663)) >>> 0) % 1000
      cells.push({
        lon: (col + (seed / 1000 - 0.5) * 0.5) * lonStep,
        lat: (row + (((seed * 7) % 1000) / 1000 - 0.5) * 0.5) * latStep,
        height: 9 + (seed % 7),
        distance: dx * dx + dy * dy,
      })
    }
  }
  return cells.sort((a, b) => a.distance - b.distance)
}
