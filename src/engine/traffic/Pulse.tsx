import {useFrame} from '@react-three/fiber'
import {useRef} from 'react'
import * as THREE from 'three'

/** One finite observer-local pulse; no inferred transmitter or path. */
export function Pulse({point}: {point: THREE.Vector3}) {
  const mesh = useRef<THREE.Mesh>(null)
  const material = useRef<THREE.MeshBasicMaterial>(null)
  const elapsed = useRef(0)
  useFrame((_, delta) => {
    elapsed.current += delta
    const t = Math.min(1, elapsed.current / 2)
    if (mesh.current) {
      mesh.current.scale.setScalar(1 + t * 5)
      mesh.current.visible = t < 1
    }
    if (material.current) material.current.opacity = (1 - t) * 0.75
  })
  return (
    <mesh ref={mesh} position={point} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.2, 0.3, 32]} />
      <meshBasicMaterial ref={material} color="#63e1ff" transparent side={THREE.DoubleSide} />
    </mesh>
  )
}
