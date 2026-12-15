import {cameraPosition, MAX_CAMERA_PITCH, type CameraPose} from './cameraController'

type Point = {x: number; y: number; z: number}
type Height = (x: number, z: number) => number | null
type Obstacle = (from: Point, to: Point) => boolean

const DEG = Math.PI / 180
const noBuildings: Obstacle = () => false

/** Trace to the model body, not the label. Unknown samples are not clear.
 * Bound the work to 128 samples; close views sample approximately every 8 m. */
export function stationVisible(
  pose: CameraPose,
  target: Point,
  height: Height,
  obstacles: Obstacle = noBuildings,
) {
  const eye = cameraPosition(pose)
  const ground = height(eye.x, eye.z)
  if (ground === null || eye.y < ground + 12) return false
  const samples = Math.min(
    128,
    Math.max(8, Math.ceil(Math.hypot(eye.x - target.x, eye.z - target.z) / 8)),
  )
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const x = target.x + (eye.x - target.x) * t
    const z = target.z + (eye.z - target.z) * t
    const y = target.y + (eye.y - target.y) * t
    const surface = height(x, z)
    if (surface === null || surface + 2 > y) return false
  }
  return !obstacles(eye, target)
}

/** Search the same range first. Score angular deviation to keep a low
 * cinematic shot where practical, otherwise raise the view above the ridge. */
export function chooseStationView(
  pose: CameraPose,
  target: Point,
  height: Height,
  obstacles: Obstacle = noBuildings,
  keepBearing = false,
): CameraPose | undefined {
  const pitch = Math.max(0.01, Math.min(MAX_CAMERA_PITCH, pose.pitch))
  const candidates: {bearing: number; pitch: number; cost: number}[] = []
  const turns = keepBearing ? [0] : [0, 30, -30, 60, -60, 90, -90, 135, -135, 180]
  const tilts = [pitch]
  for (let p = pitch - 8 * DEG; p > 0.01; p -= 8 * DEG) tilts.push(p)
  if (pitch > 0.01) tilts.push(0.01)
  for (const turn of turns)
    for (const tilt of tilts)
      candidates.push({
        bearing: pose.bearing + turn * DEG,
        pitch: tilt,
        cost: Math.abs(turn) * 0.45 + (pitch - tilt) / DEG,
      })
  candidates.sort((a, b) => a.cost - b.cost)
  for (const {bearing, pitch} of candidates) {
    const candidate = {...pose, bearing, pitch}
    if (stationVisible(candidate, target, height, obstacles)) return candidate
  }
  return undefined
}
