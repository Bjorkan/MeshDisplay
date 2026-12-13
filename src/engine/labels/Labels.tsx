import {useFrame} from '@react-three/fiber'
import {useMemo} from 'react'
import * as THREE from 'three'

// HTML labels live in the regular React DOM, with projected positions
// updated by the Three.js render loop (no React state update per frame).
// Collision-aware priority layout arrives with M3 (ROADMAP section 8.3).
export function LabelProjection({
  points,
  elements,
}: {
  points: Map<string, THREE.Vector3>
  elements: Map<string, HTMLElement>
}) {
  const projected = useMemo(() => new THREE.Vector3(), [])
  useFrame(({camera, size}) => {
    for (const [id, element] of elements) {
      const p = points.get(id)
      if (!p) {
        element.style.visibility = 'hidden'
        continue
      }
      projected.copy(p)
      projected.y += 0.5
      projected.project(camera)
      const visible =
        Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1
      element.style.visibility = visible ? 'visible' : 'hidden'
      if (visible)
        element.style.transform =
          'translate3d(' +
          ((projected.x + 1) * size.width) / 2 +
          'px,' +
          ((1 - projected.y) * size.height) / 2 +
          'px,0) translate(-50%,-100%)'
    }
  })
  return null
}

export function NodeLabelLayer({
  nodes,
  elements,
  selectedId,
  onSelect,
}: {
  nodes: {id: string; name: string}[]
  elements: Map<string, HTMLElement>
  selectedId: string | undefined
  onSelect: (id: string | null) => void
}) {
  return (
    <div className="node-label-layer">
      {nodes.map((n) => (
        <button
          key={n.id}
          type="button"
          className="node-label"
          aria-pressed={selectedId === n.id}
          onClick={() => onSelect(selectedId === n.id ? null : n.id)}
          ref={(el) => {
            if (el) elements.set(n.id, el)
            else elements.delete(n.id)
          }}
        >
          {n.name}
        </button>
      ))}
    </div>
  )
}
