import type {TrafficEvent} from '../../shared/types'
import type {CameraPose} from './cameraController'

export type FollowSample = {
  event: TrafficEvent
  x: number
  y: number
  z: number
  t: number
}
export type FollowSubject = {ref: string; legId: string}
const MAX_FOLLOW_MS = 15000
const MAX_SAMPLE_AGE_MS = 250

function near(sample: FollowSample, pose: CameraPose) {
  return Math.hypot(sample.x - pose.x, sample.z - pose.z) <= pose.range * 0.6
}

/** Only an already visible, real packet with a known consecutive next hop
 * qualifies. Do not select a speculative route or legacy link animation. */
export function chooseFollow(
  samples: readonly FollowSample[],
  events: readonly TrafficEvent[],
  pose: CameraPose,
): FollowSubject | undefined {
  if (pose.range < 500 || pose.range > 15000) return
  const byId = new Map(events.map((event) => [event.id, event]))
  const candidates = samples.filter(({event, t, ...point}) => {
    if (!event.packetRef || t > 0.65 || !byId.has(event.id) || !near({event, t, ...point}, pose))
      return false
    return events.some(
      (next) =>
        next.previousId === event.id &&
        next.packetRef === event.packetRef &&
        next.from === event.to &&
        next.id !== event.id,
    )
  })
  candidates.sort((a, b) => a.t - b.t || a.event.id.localeCompare(b.event.id))
  const event = candidates[0]?.event
  if (event?.packetRef) return {ref: event.packetRef, legId: event.id}
}

/** Follow the existing animation; never change its timeline or chase a
 * different packet. A conservative, bounded pan retains geographical context. */
export class PacketFollow {
  private legId: string
  private lastSeen: number
  private readonly startAt: number
  private vx = 0
  private vz = 0

  constructor(
    readonly subject: FollowSubject,
    now: number,
  ) {
    this.legId = subject.legId
    this.lastSeen = this.startAt = now
  }

  advance(
    now: number,
    dt: number,
    pose: CameraPose,
    samples: readonly FollowSample[],
    sampledAt: number,
  ): CameraPose | undefined {
    if (now - this.startAt >= MAX_FOLLOW_MS || now - sampledAt > MAX_SAMPLE_AGE_MS) return
    const matching = samples.filter((sample) => sample.event.packetRef === this.subject.ref)
    let sample = matching.find((entry) => entry.event.id === this.legId)
    if (!sample) {
      sample = matching.find((entry) => entry.event.previousId === this.legId)
      if (sample) this.legId = sample.event.id
    }
    if (!sample) {
      if (now - this.lastSeen > MAX_SAMPLE_AGE_MS) return
      this.vx = 0
      this.vz = 0
      return pose
    }
    if (!near(sample, pose)) return
    this.lastSeen = now
    const seconds = Math.min(100, Math.max(0, dt)) / 1000
    const dx = sample.x - pose.x
    const dz = sample.z - pose.z
    const distance = Math.hypot(dx, dz)
    const speed = Math.min(pose.range * 0.18, Math.max(0, distance - pose.range * 0.06) * 0.8)
    const weight = 1 - Math.exp(-seconds / 0.35)
    this.vx += ((distance ? (dx / distance) * speed : 0) - this.vx) * weight
    this.vz += ((distance ? (dz / distance) * speed : 0) - this.vz) * weight
    return {...pose, x: pose.x + this.vx * seconds, z: pose.z + this.vz * seconds}
  }
}
