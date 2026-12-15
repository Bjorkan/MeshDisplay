import * as THREE from 'three'
import {LINK_WINDOW_MS, TRAFFIC_EVENT_WINDOW_MS} from '../../shared/api'
import type {Link, Snapshot} from '../../shared/types'
import {PACKET_DURATION_MS} from './trafficTimeline'

export type GrowthState = {
  value: number
  createdAt: number
  lastHeard: number
  followsPacket: boolean
}

/** Stable directed link animation, independent of geometry rebuilds and LOD. */
export class LinkGrowth {
  private readonly states = new Map<string, GrowthState>()

  track(link: Link, data: Snapshot, now: number, reducedMotion: boolean): GrowthState {
    const key = link.from + '>' + link.to
    const event = data.trafficEvents?.find(
      (event) => event.from === link.from && event.to === link.to && event.heardAt === link.time,
    )
    const age = (data.trafficGeneratedAt ?? data.generatedAt) - (event?.receivedAt ?? link.time)
    const old = this.states.get(key)
    if (old && link.time <= old.lastHeard + LINK_WINDOW_MS) {
      old.lastHeard = Math.max(old.lastHeard, link.time)
      if (link.persistent || reducedMotion) old.value = 1
      return old
    }
    const state = {
      value: link.persistent || reducedMotion || age > TRAFFIC_EVENT_WINDOW_MS ? 1 : 0,
      createdAt: now,
      lastHeard: link.time,
      followsPacket: false,
    }
    this.states.set(key, state)
    return state
  }

  prune(wallTime: number) {
    for (const [key, state] of this.states)
      if (wallTime - state.lastHeard > LINK_WINDOW_MS) this.states.delete(key)
  }
}

/** Reveal from curve parameter 0 (sender) toward 1 (receiver). A pending
 * successor stays at zero until its previous hop has reached the node. */
export function advanceGrowth(state: GrowthState, packetProgress: number | undefined, now: number) {
  if (state.value >= 1) return 1
  if (packetProgress !== undefined) {
    state.followsPacket = true
    state.value = Math.max(state.value, packetProgress)
  } else if (state.followsPacket) {
    state.value = 1
  } else {
    state.value = Math.max(state.value, Math.min(1, (now - state.createdAt) / PACKET_DURATION_MS))
  }
  return state.value
}

export const LINK_RETRACT_MS = PACKET_DURATION_MS

/** Same duration and curve direction as link creation. */
export function linkRetraction(time: number, now: number, persistent = false, reduced = false) {
  if (persistent || now < time + LINK_WINDOW_MS) return 0
  return reduced ? 1 : Math.min(1, (now - time - LINK_WINDOW_MS) / LINK_RETRACT_MS)
}

/** Clip within each triangle, not by whole beam segments. Geometry is
 * allocated once; only a uniform changes during each animation frame. */
export function installLinkGrowth(
  geometry: THREE.BufferGeometry,
  material: THREE.MeshBasicMaterial,
  state: GrowthState,
  retract = {value: 0},
) {
  if (!geometry.hasAttribute('trafficProgress')) {
    const uv = geometry.getAttribute('uv')
    const progress = new Float32Array(uv.count)
    for (let i = 0; i < uv.count; i++) progress[i] = uv.getX(i)
    geometry.setAttribute('trafficProgress', new THREE.BufferAttribute(progress, 1))
  }
  const compile = material.onBeforeCompile.bind(material)
  const cacheKey = material.customProgramCacheKey()
  const uniform = {value: state.value}
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer)
    shader.uniforms.linkReveal = uniform
    shader.uniforms.linkRetract = retract
    shader.vertexShader =
      'attribute float trafficProgress;\nvarying float vTrafficProgress;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTrafficProgress = trafficProgress;',
      )
    shader.fragmentShader =
      'uniform float linkReveal;\nuniform float linkRetract;\nvarying float vTrafficProgress;\n' +
      shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nif (linkReveal <= 0.0 || linkRetract >= 1.0 || vTrafficProgress > linkReveal || vTrafficProgress < linkRetract) discard;',
      )
  }
  material.customProgramCacheKey = () => cacheKey + ':link-growth-v2'
  return uniform
}
