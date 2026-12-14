import {useFrame} from '@react-three/fiber'
import {useRef} from 'react'
import * as THREE from 'three'
import {eventProgress, type LiveVisualEvent} from '../../shared/radio'

/** One finite observer-local pulse; no inferred transmitter or path. */
export function Pulse({
  point,
  event,
}: {
  point: THREE.Vector3
  event: Extract<LiveVisualEvent, {kind: 'observer-pulse'}>
}) {
  const mesh = useRef<THREE.Mesh>(null)
  const material = useRef<THREE.MeshBasicMaterial>(null)
  useFrame(() => {
    if (!mesh.current || !material.current) return
    const t = eventProgress(event, Date.now())
    mesh.current.visible = t !== null
    if (t === null) return
    mesh.current.scale.setScalar(1 + t * 5)
    material.current.opacity = (1 - t) * 0.75
  })
  return (
    <mesh ref={mesh} visible={false} position={point} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.2, 0.3, 32]} />
      <meshBasicMaterial ref={material} color="#63e1ff" transparent side={THREE.DoubleSide} />
    </mesh>
  )
}
