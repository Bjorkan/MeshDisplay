const DEG = Math.PI / 180
export const MAX_CAMERA_PITCH_DEG = 82
export const MAX_CAMERA_PITCH = MAX_CAMERA_PITCH_DEG * DEG

/** Three.js polar angles: 0 is overhead, 90 is horizontal. */
export const TOUR_PITCH = {
  station: 72,
  neighborhood: 64,
  overview: 55,
  replay: 1,
  flyover: 52,
} as const

const ORBIT_SPEED = DEG
const ORBIT_ACCELERATION = ORBIT_SPEED / 0.6
const MAX_FRAME_MS = 100
const SUSPEND_GAP_MS = 250

/** Frame-driven camera motion. The renderer owns the camera and applies each
 * sample; this controller owns only its monotonic motion clock. */
export class CameraController {
  private lastAt: number | undefined
  private velocity = 0

  interrupt() {
    this.lastAt = undefined
    this.velocity = 0
  }

  /** Exact integration of a linear acceleration ramp, independent of FPS.
   * Do not catch up after browser suspension or a long rendering stall. */
  orbit(now: number, enabled: boolean) {
    const elapsed = this.lastAt === undefined ? 0 : now - this.lastAt
    this.lastAt = now
    if (elapsed < 0 || elapsed > SUSPEND_GAP_MS) this.velocity = 0
    const dt = elapsed < 0 || elapsed > SUSPEND_GAP_MS ? 0 : Math.min(MAX_FRAME_MS, elapsed) / 1000
    const goal = enabled ? ORBIT_SPEED : 0
    const ramp = Math.min(dt, Math.abs(goal - this.velocity) / ORBIT_ACCELERATION)
    const next = this.velocity + Math.sign(goal - this.velocity) * ORBIT_ACCELERATION * ramp
    const radians = ((this.velocity + next) / 2) * ramp + goal * (dt - ramp)
    this.velocity = ramp < dt ? goal : next
    return {radians, needsFrame: enabled || this.velocity > 1e-8}
  }
}

// Pose uses local metres and radians, with Three.js spherical bearing.
export type CameraPose = {
  x: number
  y: number
  z: number
  range: number
  bearing: number
  pitch: number
}

export type FlightPhase = 'lift' | 'travel' | 'approach'

type FlightLeg = {phase: FlightPhase; to: CameraPose; duration: number}

const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => t * t * t * (10 + t * (-15 + t * 6))

export function cameraPosition(pose: CameraPose) {
  const horizontal = Math.sin(pose.pitch) * pose.range
  return {
    x: pose.x + Math.sin(pose.bearing) * horizontal,
    y: pose.y + Math.cos(pose.pitch) * pose.range,
    z: pose.z + Math.cos(pose.bearing) * horizontal,
  }
}

/** Find a safe view at the same target and range. Manual exploration may
 * use unloaded terrain; automatic flights must have actual DEM coverage. */
export function terrainSafePitch(
  pose: CameraPose,
  height: (x: number, z: number) => number | null,
  clearance: number,
  requireTerrain = false,
): number | null {
  const pitch = Math.max(0.01, Math.min(MAX_CAMERA_PITCH, pose.pitch))
  for (let candidate = pitch; ; candidate = Math.max(0.01, candidate - 2 * DEG)) {
    const eye = cameraPosition({...pose, pitch: candidate})
    const ground = height(eye.x, eye.z)
    if (ground === null ? !requireTerrain : eye.y >= ground + clearance) return candidate
    if (candidate === 0.01) return null
  }
}

/** Close shots need less clearance than regional transit. An already-low
 * camera can climb out without demanding an instantaneous 220m ascent. */
export function flightClearance(phase: FlightPhase, previousClearance: number) {
  const desired = phase === 'approach' ? 12 : 220
  return Math.min(desired, Math.max(1, previousClearance - 1))
}

export function interpolatePose(from: CameraPose, to: CameraPose, progress: number): CameraPose {
  const t = smooth(Math.max(0, Math.min(1, progress)))
  const turn = Math.atan2(Math.sin(to.bearing - from.bearing), Math.cos(to.bearing - from.bearing))
  return {
    x: mix(from.x, to.x, t),
    y: mix(from.y, to.y, t),
    z: mix(from.z, to.z, t),
    range: Math.exp(mix(Math.log(from.range), Math.log(to.range), t)),
    bearing: from.bearing + turn * t,
    pitch: mix(from.pitch, to.pitch, t),
  }
}

/** Fly at a broad scale between areas, then descend around a fixed target.
 * Each phase can be held by the terrain gate without advancing its clock. */
export class CameraFlight {
  private readonly legs: FlightLeg[]
  private from: CameraPose
  private index = 0
  private elapsed = 0
  private lastAt: number | undefined
  private blockedAt: number | undefined
  pose: CameraPose
  outcome: 'arrived' | 'blocked' | undefined

  constructor(from: CameraPose, to: CameraPose, maxRange: number, glideMs?: number, pace = 1) {
    this.from = this.pose = {...from}
    // Already at the viewing altitude: glide across the area without a regional lift.
    if (glideMs !== undefined) {
      this.legs = [{phase: 'approach', to, duration: Math.max(1000, glideMs)}]
      return
    }
    const distance = Math.hypot(to.x - from.x, to.z - from.z)
    const transitRange = Math.min(maxRange, Math.max(from.range, to.range, distance * 1.2, 1200))
    // In our local Mercator frame, bearing zero means north is screen-up.
    // Turn along the shortest arc while lifting, before moving the target.
    const lift = {...from, range: transitRange, bearing: 0, pitch: 30 * DEG}
    const travel = {...to, range: transitRange, bearing: 0, pitch: lift.pitch}
    const arrival = to.range < transitRange ? to : {...to, bearing: 0}
    this.legs = [
      {
        phase: 'lift',
        to: lift,
        duration: Math.min(2400, 900 + 450 * Math.abs(Math.log(transitRange / from.range))),
      },
      {phase: 'travel', to: travel, duration: Math.min(6000, 1200 + distance / 12)},
      {
        phase: 'approach',
        to: arrival,
        duration: Math.min(3000, 1000 + 500 * Math.abs(Math.log(transitRange / to.range))),
      },
    ]
    if (distance < 150 && to.range <= from.range && from.range < 1500) {
      this.legs = [{phase: 'approach', to, duration: 1800}]
    }
    for (const leg of this.legs) leg.duration *= pace
  }

  get phase() {
    return this.legs[this.index]?.phase ?? 'approach'
  }

  /** Refine a station shot once the destination DEM is resident, before
   * the approach clock advances. Never jump an already-moving camera. */
  get approachTarget(): CameraPose | undefined {
    return this.phase === 'approach' && this.elapsed === 0
      ? this.legs[this.index]?.to
      : undefined
  }

  aimApproach(to: CameraPose) {
    if (this.approachTarget) this.legs[this.index].to = to
  }

  suspend() {
    this.lastAt = undefined
    this.blockedAt = undefined
  }

  advance(now: number, accept: (pose: CameraPose, phase: FlightPhase) => CameraPose | null) {
    if (this.outcome) return this.pose
    const leg = this.legs[this.index]
    const raw = this.lastAt === undefined ? 0 : now - this.lastAt
    this.lastAt = now
    const dt = raw >= 0 && raw <= SUSPEND_GAP_MS ? Math.min(MAX_FRAME_MS, raw) : 0
    const elapsed = Math.min(leg.duration, this.elapsed + dt)
    const proposed = interpolatePose(this.from, leg.to, elapsed / leg.duration)
    const accepted = accept(proposed, leg.phase)
    if (!accepted) {
      this.blockedAt ??= now
      if (now - this.blockedAt >= 15000) this.outcome = 'blocked'
      return this.pose
    }
    this.blockedAt = undefined
    this.elapsed = elapsed
    this.pose = accepted
    if (elapsed === leg.duration) {
      this.from = accepted
      this.elapsed = 0
      this.index++
      if (this.index === this.legs.length) this.outcome = 'arrived'
    }
    return this.pose
  }
}
