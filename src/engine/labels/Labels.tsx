import {useFrame} from '@react-three/fiber'
import {useMemo, useRef} from 'react'
import * as THREE from 'three'
import {EDGE_H, EDGE_W, layoutLabels, type LabelPriority, type PlacedLabel} from './layout'

// HTML labels live in the regular React DOM, with projected positions
// updated by the Three.js render loop (no React state update per frame).
// Priority order, cell-occupancy collision and hysteresis keep the selected
// station readable without blinking; related off-screen stations get edge
// chips with direction and distance instead of false positions.
export function LabelProjection({
  points,
  elements,
  edges,
  priority,
  maxLabels,
}: {
  points: Map<string, THREE.Vector3>
  elements: Map<string, HTMLElement>
  edges: Map<string, HTMLElement>
  priority: Map<string, LabelPriority>
  maxLabels: number
}) {
  const projected = useMemo(() => new THREE.Vector3(), [])
  const camSpace = useMemo(() => new THREE.Vector3(), [])
  const prevVisible = useRef(new Set<string>())
  const prioRef = useRef(priority)
  prioRef.current = priority
  useFrame(({camera, size}) => {
    const prio = prioRef.current
    const items: PlacedLabel[] = []
    const screen = new Map<string, {x: number; y: number; onScreen: boolean}>()
    for (const [id, element] of elements) {
      const p = points.get(id)
      if (!p) {
        element.style.visibility = 'hidden'
        continue
      }
      projected.copy(p)
      projected.y += 0.5
      projected.project(camera)
      const x = ((projected.x + 1) * size.width) / 2
      const y = ((1 - projected.y) * size.height) / 2
      const onScreen =
        Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1
      screen.set(id, {x, y, onScreen})
      items.push({id, x, y, priority: prio.get(id) ?? 3})
    }
    const accepted = layoutLabels(items, prevVisible.current, maxLabels, size.width, size.height)
    prevVisible.current = accepted
    for (const [id, element] of elements) {
      const s = screen.get(id)
      if (!s || !accepted.has(id) || !s.onScreen) {
        element.style.visibility = 'hidden'
        continue
      }
      element.style.visibility = 'visible'
      element.style.transform = `translate3d(${s.x}px,${s.y}px,0) translate(-50%,-100%)`
    }
    // Off-screen direction indicators for related stations.
    for (const [id, element] of edges) {
      const p = points.get(id)
      if (!p) {
        element.style.visibility = 'hidden'
        continue
      }
      camSpace.copy(p)
      camSpace.y += 0.5
      camSpace.applyMatrix4(camera.matrixWorldInverse)
      const behind = camSpace.z > 0
      projected.copy(p)
      projected.y += 0.5
      projected.project(camera)
      let nx = projected.x
      let ny = projected.y
      if (behind) {
        nx = -nx
        ny = -ny
      }
      const onScreen =
        !behind &&
        Math.abs(projected.x) <= 1 &&
        Math.abs(projected.y) <= 1 &&
        Math.abs(projected.z) <= 1
      if (onScreen) {
        element.style.visibility = 'hidden'
        continue
      }
      const angle = Math.atan2(ny, nx)
      const m = 28
      const ex = Math.cos(angle)
      const ey = -Math.sin(angle)
      const halfW = size.width / 2 - EDGE_W / 2 - m
      const halfH = size.height / 2 - EDGE_H / 2 - m
      const t = Math.min(Math.abs(halfW / (ex || 1e-6)), Math.abs(halfH / (ey || 1e-6)))
      const x = size.width / 2 + ex * t
      const y = size.height / 2 + ey * t
      element.style.visibility = 'visible'
      element.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`
      const arrow = element.querySelector('[data-arrow]')
      if (arrow instanceof HTMLElement) arrow.style.transform = `rotate(${-angle}rad)`
    }
  })
  return null
}

export function NodeLabelLayer({
  nodes,
  elements,
  selectedId,
  relatedIds,
  priority,
  distanceLabels,
  onSelect,
}: {
  nodes: {id: string; name: string}[]
  elements: Map<string, HTMLElement>
  selectedId: string | undefined
  relatedIds: ReadonlySet<string>
  priority: Map<string, LabelPriority>
  distanceLabels: Map<string, string>
  onSelect: (id: string | null) => void
}) {
  return (
    <div className="node-label-layer">
      {nodes.map((n) => {
        const p = priority.get(n.id) ?? 3
        const cls =
          n.id === selectedId
            ? 'node-label selected'
            : relatedIds.has(n.id)
              ? 'node-label related'
              : p >= 2
                ? 'node-label dimmed'
                : 'node-label'
        return (
          <button
            key={n.id}
            type="button"
            className={cls}
            aria-pressed={selectedId === n.id}
            onClick={() => onSelect(selectedId === n.id ? null : n.id)}
            ref={(el) => {
              if (el) elements.set(n.id, el)
              else elements.delete(n.id)
            }}
          >
            <span>{n.name}</span>
            {relatedIds.has(n.id) && distanceLabels.get(n.id) ? (
              <small>{distanceLabels.get(n.id)}</small>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

export function EdgeIndicators({
  nodes,
  elements,
  distanceLabels,
}: {
  nodes: {id: string; name: string}[]
  elements: Map<string, HTMLElement>
  distanceLabels: Map<string, string>
}) {
  return (
    <div className="edge-indicator-layer" aria-hidden="true">
      {nodes.map((n) => (
        <div
          key={n.id}
          className="edge-indicator"
          ref={(el) => {
            if (el) elements.set(n.id, el)
            else elements.delete(n.id)
          }}
        >
          <span data-arrow>→</span>
          <span>{n.name}</span>
          {distanceLabels.get(n.id) ? <small>{distanceLabels.get(n.id)}</small> : null}
        </div>
      ))}
    </div>
  )
}
