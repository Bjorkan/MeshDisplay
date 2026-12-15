const DEG = Math.PI / 180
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
    const dt =
      elapsed < 0 || elapsed > SUSPEND_GAP_MS ? 0 : Math.min(MAX_FRAME_MS, elapsed) / 1000
    const goal = enabled ? ORBIT_SPEED : 0
    const ramp = Math.min(dt, Math.abs(goal - this.velocity) / ORBIT_ACCELERATION)
    const next = this.velocity + Math.sign(goal - this.velocity) * ORBIT_ACCELERATION * ramp
    const radians = ((this.velocity + next) / 2) * ramp + goal * (dt - ramp)
    this.velocity = ramp < dt ? goal : next
    return {radians, needsFrame: enabled || this.velocity > 1e-8}
  }
}
