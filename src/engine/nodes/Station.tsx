import * as THREE from 'three'
import {drawnMastHeight} from './anchors'
import {position} from '../geo/projection'
import type {Node, Snapshot} from '../../shared/types'

/**
 * Role-silhouette station markers. Marker scale, not physical models: at a
 * 50 km site radius a true-scale mast would be sub-pixel, so the marker
 * stays readable while the emitter anchor (top sphere) stays consistent
 * with link endpoints via `emitterY`. Meter-scale close-up models arrive
 * with camera LOD. Anchored to sampled terrain via groundY.
 */
export function Station({
  node,
  site,
  groundY,
  selected,
  onSelect,
}: {
  node: Node
  site: Snapshot['site']
  groundY: number
  selected: boolean
  onSelect: (id: string | null) => void
}) {
  const [x, , z] = position(node, site),
    color = selected ? '#ffffff' : node.kind === 'observer' ? '#ffcd79' : '#62dcf8'
  const h = drawnMastHeight(node.kind)
  const ringR = 0.42 * (h / 1.3) + 0.11
  return (
    <group
      position={[x, groundY, z]}
      scale={selected ? 1.35 : 1}
      onClick={(e) => {
        e.stopPropagation()
        onSelect(selected ? null : node.id)
      }}
    >
      {node.kind === 'room' ? (
        <>
          <mesh position={[0, h * 0.3, 0]} castShadow>
            <boxGeometry args={[0.5, h * 0.6, 0.5]} />
            <meshStandardMaterial color="#8b8d90" />
          </mesh>
          <mesh position={[0, h * 0.6 + 0.2, 0]} castShadow>
            <cylinderGeometry args={[0.02, 0.02, 0.4, 6]} />
            <meshStandardMaterial color="#a6b8bf" />
          </mesh>
        </>
      ) : (
        <>
          <mesh position={[0, h / 2, 0]} castShadow>
            <cylinderGeometry args={[node.kind === 'observer' ? 0.05 : 0.035, 0.14, h, 6]} />
            <meshStandardMaterial color="#a6b8bf" />
          </mesh>
          {node.kind !== 'observer' && (
            <>
              <mesh position={[0, h * 0.72, 0]}>
                <boxGeometry args={[0.5, 0.03, 0.03]} />
                <meshStandardMaterial color="#8f9aa0" />
              </mesh>
              <mesh position={[0, h * 0.5, 0]}>
                <boxGeometry args={[0.36, 0.03, 0.03]} />
                <meshStandardMaterial color="#8f9aa0" />
              </mesh>
            </>
          )}
        </>
      )}
      <mesh position={[0, h + 0.05, 0]}>
        <sphereGeometry args={[0.15, 10, 8]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {selected ? (
        <>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
            <ringGeometry args={[ringR, ringR + 0.11, 32, 1, 0, 2.6]} />
            <meshBasicMaterial color={color} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
            <ringGeometry args={[ringR, ringR + 0.11, 32, 1, Math.PI, 2.6]} />
            <meshBasicMaterial color={color} side={THREE.DoubleSide} />
          </mesh>
        </>
      ) : (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
          <ringGeometry args={[ringR, ringR + 0.07, 32]} />
          <meshBasicMaterial color={color} side={THREE.DoubleSide} transparent opacity={0.7} />
        </mesh>
      )}
    </group>
  )
}
