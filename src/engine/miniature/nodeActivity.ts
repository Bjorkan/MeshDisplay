import type {TrafficEvent} from '../../shared/types'
import type {HopPhase} from '../map/trafficTimeline'

export const REACTION_MS = 650
export const MAX_NODE_REACTIONS = 256

export type NodeReaction = {id: string; phase: HopPhase; at: number}

/** Visual events belong to the presentation clock, not snapshot arrival time.
 * One recent indicator per node and direction. No repeating timer. */
export class NodeActivity {
  private readonly events = new Map<string, NodeReaction>()

  record(event: TrafficEvent, phase: HopPhase, at: number) {
    const id = phase === 'departure' ? event.from : event.to
    const key = id + ':' + phase
    this.events.delete(key)
    this.events.set(key, {id, phase, at})
    while (this.events.size > MAX_NODE_REACTIONS)
      this.events.delete(this.events.keys().next().value!)
  }

  active(now: number) {
    const reactions: NodeReaction[] = []
    for (const [key, event] of this.events) {
      if (now < event.at || now - event.at >= REACTION_MS) this.events.delete(key)
      else reactions.push(event)
    }
    return reactions
  }

  clear() {
    this.events.clear()
  }
}
