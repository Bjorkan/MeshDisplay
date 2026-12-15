import type {Node, PacketHighlight, Snapshot} from '../../shared/types'
import type {FollowSubject} from './packetFollow'
import {
  chooseTourNeighborhood,
  chooseTrafficNeighborhood,
  neighborhoodActivity,
  type Neighborhood,
} from './neighborhood'
import {TrafficPriority} from './trafficPriority'
import {repeaterNeighbors} from './repeaterNeighbors'

const KINDS = ['repeater', 'room', 'observer', 'companion'] as const
const INTRO_MS = 24000
const OVERVIEW_MS = 70000
const SHOWCASE_MS = 50000
const REST_MS = 16000
export const STATION_VISIT_MAX_AGE_MS = 24 * 60 * 60 * 1000

export function recentlyHeard(node: Node | undefined, now: number): node is Node {
  return (
    !!node &&
    Number.isFinite(node.lastSeen) &&
    node.lastSeen > 0 &&
    node.lastSeen <= now &&
    now - node.lastSeen < STATION_VISIT_MAX_AGE_MS
  )
}
export const CITY_HOLD_MS = 300000
export const CITY_QUIET_MS = 30000

export type TourStop =
  | {kind: 'overview'}
  | {kind: 'station'; nodeId: string; lon: number; lat: number}
  | {kind: 'neighbor'; nodeId: string; neighborId: string; lon: number; lat: number}
  | {kind: 'packet'; subject: FollowSubject}
  | {kind: 'replay'; highlight: PacketHighlight}
  | ({kind: 'neighborhood'} & Neighborhood)

export type DirectorState =
  'overview' | 'flight' | 'showcase' | 'rest' | 'packet-follow' | 'neighborhood' | 'replay'

function family(node: Node) {
  return node.kind === 'room_server' ? 'room' : node.kind
}

function positioned(node: Node | undefined): node is Node & {lat: number; lon: number} {
  return (
    !!node &&
    node.lat !== null &&
    node.lon !== null &&
    Number.isFinite(node.lat) &&
    Number.isFinite(node.lon) &&
    Math.abs(node.lat) < 85 &&
    Math.abs(node.lon) <= 180
  )
}

/** A presentation director only chooses subjects; it never mutates a camera
 * or manual selection. Its clock advances only on visible render frames. */
export class CameraDirector {
  state: DirectorState = 'overview'
  subject: string | undefined
  neighborSubject: string | undefined
  private traffic = new TrafficPriority()
  private deferredStation: string | undefined
  private overviewEstablished = false
  private neighborsPlanned = false
  private neighborQueue: Extract<TourStop, {kind: 'neighbor'}>[] = []
  private remaining = INTRO_MS
  private pending: TourStop | undefined
  private visits = 0
  private followed = false
  private neighborhoodShown = false
  private lastNeighborhood: string[] = []
  private city:
    {ids: string[]; quietMs: number; latest: number | undefined; snapshot?: Snapshot} | undefined
  private replayShown = false
  private nextHighlight: PacketHighlight['kind'] = 'distance'
  private readonly replayed = new Map<string, number>()
  private lastStation: string | undefined
  private kindIndex = 0
  private order = 0
  private readonly visited = new Map<string, number>()

  reset() {
    this.traffic = new TrafficPriority()
    this.deferredStation = undefined
    this.overviewEstablished = false
    this.state = 'overview'
    this.subject = undefined
    this.neighborSubject = undefined
    this.neighborsPlanned = false
    this.neighborQueue = []
    this.remaining = INTRO_MS
    this.pending = undefined
    this.visits = 0
    this.followed = false
    this.neighborhoodShown = false
    this.lastNeighborhood = []
    this.city = undefined
    this.replayShown = false
    this.lastStation = undefined
    this.kindIndex = 0
    this.order = 0
    this.visited.clear()
  }

  get busy() {
    return this.traffic.busy
  }

  get trafficPackets() {
    return this.traffic.packets
  }

  get trafficLegs() {
    return this.traffic.legs
  }

  /** Called even during a camera flight or replay, not only between stops. */
  observeTraffic(data: Snapshot, now = Date.now()) {
    const wasBusy = this.busy
    this.traffic.update(data, now)
    if (wasBusy !== this.busy && !this.pending && !this.city) this.remaining = 0
  }

  /** Overview and city flights remain uninterrupted. Defer close shots
   * without treating an interrupted station/replay as a completed visit. */
  get shouldDeferForTraffic() {
    return (
      this.busy &&
      (this.state === 'showcase' ||
        this.state === 'packet-follow' ||
        this.state === 'replay' ||
        (this.pending !== undefined &&
          this.pending.kind !== 'overview' &&
          this.pending.kind !== 'neighborhood'))
    )
  }

  deferForTraffic() {
    if (!this.shouldDeferForTraffic) return false
    const stop = this.pending
    const station =
      stop?.kind === 'station' || stop?.kind === 'neighbor'
        ? stop.nodeId
        : this.state === 'showcase'
          ? this.subject
          : undefined
    if (station) {
      this.deferredStation = station
      if (stop?.kind === 'neighbor' || this.state === 'showcase')
        this.visits = Math.max(0, this.visits - 1)
    }
    if (stop?.kind === 'replay') {
      this.replayed.delete(stop.highlight.packetRef)
      this.nextHighlight = stop.highlight.kind
      this.replayShown = false
    }
    if (stop?.kind === 'packet') this.followed = false
    this.pending = undefined
    this.subject = undefined
    this.neighborSubject = undefined
    this.neighborQueue = []
    this.neighborsPlanned = false
    this.state = 'rest'
    this.remaining = 0
    return true
  }

  get canChoosePacket() {
    return !this.busy && !this.pending && !this.followed && this.visits < 3 && this.remaining <= 100
  }

  advance(
    dt: number,
    data: Snapshot,
    packet?: FollowSubject,
    replayEnabled = false,
    now = Date.now(),
  ): TourStop | undefined {
    this.observeTraffic(data, now)
    this.deferForTraffic()
    if (this.pending) return undefined
    if (this.state === 'showcase' && this.subject && !this.neighborsPlanned) {
      this.neighborsPlanned = true
      const node = data.nodes.find((entry) => entry.id === this.subject)
      if (positioned(node) && recentlyHeard(node, now) && node.kind === 'repeater') {
        this.neighborQueue = repeaterNeighbors(data, node.id, (neighbor) =>
          recentlyHeard(neighbor, now),
        ).map((neighbor) => ({
          kind: 'neighbor',
          nodeId: node.id,
          neighborId: neighbor.id,
          lon: node.lon,
          lat: node.lat,
        }))
        if (this.neighborQueue.length) this.remaining = Math.min(this.remaining, 25000)
      }
    }
    const elapsed = Math.min(100, Math.max(0, dt))
    this.remaining -= elapsed
    if (this.city) {
      this.city.quietMs += elapsed
      if (this.city.snapshot !== data) {
        this.city.snapshot = data
        const latest = neighborhoodActivity(data, this.city.ids, now)
        if (this.city.latest === undefined) this.city.latest = latest
        else if (latest > this.city.latest) {
          this.city.latest = latest
          this.city.quietMs = 0
        }
      }
      if (this.city.quietMs >= CITY_QUIET_MS) this.remaining = 0
    }
    if (this.remaining > 0) return undefined
    this.city = undefined
    this.neighborSubject = undefined
    const neighbor = this.neighborQueue.shift()
    if (
      neighbor &&
      data.nodes.some((node) => node.id === neighbor.nodeId && recentlyHeard(node, now)) &&
      data.nodes.some((node) => node.id === neighbor.neighborId && recentlyHeard(node, now))
    ) {
      this.pending = neighbor
      this.state = 'flight'
      return neighbor
    }
    let stop: TourStop | undefined
    if (this.busy) {
      // Prefer a live city cluster over a narrow shot. After a city hold,
      // alternate to another active area or a regional overview.
      const previous = this.state === 'neighborhood' ? this.lastNeighborhood : []
      const cluster = chooseTrafficNeighborhood(data, now, previous)
      if (cluster) stop = {kind: 'neighborhood', ...cluster}
      else if (this.state === 'overview' && this.overviewEstablished) {
        // Already showing the entire region: don't perform a redundant flight.
        this.remaining = OVERVIEW_MS
        return undefined
      } else stop = {kind: 'overview'}
    } else if (this.deferredStation) {
      const node = data.nodes.find((entry) => entry.id === this.deferredStation)
      const target = node?.assoc ? data.nodes.find((entry) => entry.id === node.assoc) : node
      this.deferredStation = undefined
      if (recentlyHeard(node, now) && positioned(target) && recentlyHeard(target, now))
        stop = {kind: 'station', nodeId: node.id, lon: target.lon, lat: target.lat}
      else stop = this.choose(data, now)
    } else if (this.visits >= 3) {
      this.visits = 0
      this.followed = false
      this.neighborhoodShown = false
      this.replayShown = false
      stop = {kind: 'overview'}
    } else if (packet && !this.followed) {
      this.followed = true
      stop = {kind: 'packet', subject: packet}
    } else {
      if (replayEnabled && this.visits >= 2 && !this.replayShown) {
        this.replayShown = true
        const highlight = this.chooseHighlight(data, now)
        if (highlight) stop = {kind: 'replay', highlight}
      }
      if (!stop && this.visits >= 2 && !this.neighborhoodShown) {
        this.neighborhoodShown = true
        const cluster = chooseTourNeighborhood(data, this.lastStation, this.lastNeighborhood, now)
        if (cluster) stop = {kind: 'neighborhood', ...cluster}
      }
      stop ??= this.choose(data, now)
    }
    if (!stop) {
      this.state = 'rest'
      this.subject = undefined
      this.remaining = REST_MS
      return undefined
    }
    this.overviewEstablished = false
    this.state = stop.kind === 'packet' ? 'packet-follow' : 'flight'
    this.subject = undefined
    this.pending = stop
    return stop
  }

  complete(arrived: boolean) {
    const stop = this.pending
    if (!stop) return
    this.pending = undefined
    if (stop.kind === 'neighbor') {
      this.state = 'showcase'
      this.neighborSubject = arrived ? stop.neighborId : undefined
      this.remaining = arrived ? 20000 : 100
      return
    }
    if (stop.kind === 'packet' || stop.kind === 'replay') {
      this.state = 'rest'
      this.remaining = REST_MS
      return
    }
    if (!arrived) {
      // A failed destination is also rotated out of the immediate schedule.
      if (stop.kind === 'station') this.visited.set(stop.nodeId, ++this.order)
      this.state = 'rest'
      this.remaining = REST_MS
      return
    }
    if (stop.kind === 'neighborhood') {
      this.state = 'neighborhood'
      this.lastNeighborhood = stop.nodeIds
      this.remaining = stop.activePairs ? CITY_HOLD_MS : SHOWCASE_MS
      this.city = stop.activePairs ? {ids: stop.nodeIds, quietMs: 0, latest: undefined} : undefined
    } else if (stop.kind === 'overview') {
      this.overviewEstablished = true
      this.state = 'overview'
      this.remaining = OVERVIEW_MS
    } else {
      this.visited.set(stop.nodeId, ++this.order)
      this.visits++
      this.subject = stop.nodeId
      this.neighborSubject = undefined
      this.neighborsPlanned = false
      this.neighborQueue = []
      this.lastStation = stop.nodeId
      this.state = 'showcase'
      this.remaining = SHOWCASE_MS
    }
  }

  replayStarted() {
    if (this.pending?.kind === 'replay') this.state = 'replay'
  }

  private chooseHighlight(data: Snapshot, now: number) {
    for (const [ref, at] of this.replayed) {
      if (now - at >= 20 * 60 * 1000) this.replayed.delete(ref)
    }
    const ids = new Set(data.nodes.map((node) => node.id))
    const pool = (data.highlights ?? []).filter(
      (item) =>
        now - item.heardAt >= 15000 &&
        now - item.heardAt <= 86400000 &&
        !this.replayed.has(item.packetRef) &&
        item.route.every((leg) => ids.has(leg.from) && ids.has(leg.to)),
    )
    const chosen = pool.find((item) => item.kind === this.nextHighlight) ?? pool[0]
    if (chosen) {
      this.replayed.set(chosen.packetRef, now)
      while (this.replayed.size > 64) this.replayed.delete(this.replayed.keys().next().value!)
      this.nextHighlight = chosen.kind === 'distance' ? 'observers' : 'distance'
    }
    return chosen
  }

  private choose(data: Snapshot, now: number): TourStop | undefined {
    const nodes = new Map(data.nodes.map((node) => [node.id, node]))
    for (const id of this.visited.keys()) if (!nodes.has(id)) this.visited.delete(id)
    const activity = new Map<string, number>()
    for (const event of data.trafficEvents ?? []) {
      for (const id of [event.from, event.to]) activity.set(id, (activity.get(id) ?? 0) + 1)
    }
    const upstreamActivity = new Map<string, number>()
    for (const subject of data.directorSubjects ?? [])
      upstreamActivity.set(
        subject.nodeId,
        Math.max(upstreamActivity.get(subject.nodeId) ?? 0, subject.observations),
      )
    const candidates = data.nodes.flatMap((node) => {
      // Associated observers use their verified primary position, not a
      // fabricated independent geographical location.
      const target = node.assoc ? nodes.get(node.assoc) : node
      if (!positioned(target) || !recentlyHeard(node, now) || !recentlyHeard(target, now)) return []
      return [{node, target}]
    })
    for (let offset = 0; offset < KINDS.length; offset++) {
      const index = (this.kindIndex + offset) % KINDS.length
      const pool = candidates.filter(({node}) => family(node) === KINDS[index])
      if (!pool.length) continue
      pool.sort(
        (a, b) =>
          (this.visited.get(a.node.id) ?? 0) - (this.visited.get(b.node.id) ?? 0) ||
          (upstreamActivity.get(b.node.id) ?? 0) - (upstreamActivity.get(a.node.id) ?? 0) ||
          (activity.get(b.node.id) ?? 0) - (activity.get(a.node.id) ?? 0) ||
          a.node.id.localeCompare(b.node.id),
      )
      this.kindIndex = (index + 1) % KINDS.length
      const {node, target} = pool[0]
      return {kind: 'station', nodeId: node.id, lon: target.lon, lat: target.lat}
    }
    return undefined
  }
}
