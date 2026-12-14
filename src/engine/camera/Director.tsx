import {useFrame, useThree} from '@react-three/fiber'
import {useCallback, useEffect, useMemo, useRef} from 'react'
import * as THREE from 'three'

const TRAVEL_SECONDS = 2.2
const MANUAL_PAUSE_MS = 20000

/** Minimal controls surface the director drives; satisfied by drei OrbitControls. */
export type DirectorControls = {
  target: THREE.Vector3
  autoRotate: boolean
  update: () => void
}

type Travel = {
  key: string
  t: number
  fromPos: THREE.Vector3
  toPos: THREE.Vector3
  fromTarget: THREE.Vector3
  toTarget: THREE.Vector3
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

function useReducedMotion(): boolean {
  return useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  )
}

export function useCameraDirector() {
  const controls = useRef<DirectorControls | null>(null)
  const manualUntil = useRef(0)
  const travel = useRef<Travel | null>(null)
  // A user grab cancels autonomous motion instantly and pauses it, so the
  // camera never fights the operator.
  const onStart = useCallback(() => {
    travel.current = null
    manualUntil.current = performance.now() + MANUAL_PAUSE_MS
  }, [])
  // Stable handle: Scene re-renders every snapshot poll, and the director
  // effect must not re-fire unless the focus itself changed.
  return useMemo(() => ({controls, manualUntil, travel, onStart}), [onStart])
}

export type DirectorProps = {
  director: ReturnType<typeof useCameraDirector>
  /** World-space focus point, or null for the site overview. */
  focus: THREE.Vector3 | null
  /** User-enabled automatic motion. False means fixed camera. */
  orbit: boolean
  siteRadiusKm: number
}

/**
 * Minimal cinematic camera: overview orbit, eased travel to a focused
 * station, and manual override with automatic resume. Reduced-motion users
 * get instant cuts and no auto-rotation. The full M4 director (event focus,
 * tours, presets, terrain clearance) builds on this state machine.
 */
export function CameraDirector({director, focus, orbit, siteRadiusKm: r}: DirectorProps) {
  const {camera} = useThree()
  const reducedMotion = useReducedMotion()
  // Latest focus by reference; the effect keys on focusKey so snapshot polls
  // (fresh Vector3, same coordinates) do not restart travel.
  const focusRef = useRef(focus)
  focusRef.current = focus
  const focusKey = focus
    ? `${focus.x.toFixed(2)},${focus.y.toFixed(2)},${focus.z.toFixed(2)}`
    : 'overview'

  useEffect(() => {
    const c = director.controls.current
    const current = focusRef.current
    if (!c) return
    if (reducedMotion) {
      if (current) {
        c.target.copy(current)
        camera.position.copy(current).add(new THREE.Vector3(r * 0.2, r * 0.18, r * 0.24))
      } else {
        c.target.set(0, 0, 0)
      }
      c.update()
      director.travel.current = null
      return
    }
    const toTarget = current ? current.clone() : new THREE.Vector3(0, 0, 0)
    let toPos: THREE.Vector3
    if (current) {
      const away = camera.position.clone().sub(current)
      away.y = 0
      if (away.lengthSq() < 1e-6) away.set(0.6, 0, 0.75)
      away.normalize()
      const dist = Math.min(20, Math.max(0.4, r * 0.3))
      toPos = current
        .clone()
        .add(away.multiplyScalar(dist))
        .add(new THREE.Vector3(0, dist * 0.55, 0))
    } else {
      // Return to centre without yanking the camera across the world.
      toPos = camera.position.clone()
    }
    director.travel.current = {
      key: focusKey,
      t: 0,
      fromPos: camera.position.clone(),
      toPos,
      fromTarget: c.target.clone(),
      toTarget,
    }
  }, [focusKey, camera, director, r, reducedMotion])

  useFrame((_, delta) => {
    const c = director.controls.current
    if (!c) return
    const t = director.travel.current
    if (t && t.key === focusKey) {
      t.t = Math.min(1, t.t + delta / TRAVEL_SECONDS)
      const k = easeInOutCubic(t.t)
      camera.position.lerpVectors(t.fromPos, t.toPos, k)
      c.target.lerpVectors(t.fromTarget, t.toTarget, k)
      if (t.t >= 1) director.travel.current = null
    }
    const manual = performance.now() < director.manualUntil.current
    c.autoRotate = orbit && !reducedMotion && !manual && !director.travel.current
    c.update()
  })

  return null
}
