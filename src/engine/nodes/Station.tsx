import * as THREE from 'three'
import type {WorldPoint} from '../geo/worldFrame'
import type {Node} from '../../shared/types'

/**
 * Placeholder station marker. Distinct per role by colour only for now;
 * original low-poly tower/mast/observer/room models arrive with M3
 * (docs/ROADMAP.md section 8.1). Anchored via the shared geographic frame.
 */
export function Station({
  node,
  worldPosition,
  selected,
  onSelect,
}: {
  node: Node
  worldPosition: WorldPoint
  selected: boolean
  onSelect: (id: string | null) => void
}) {
  const color = selected ? '#ffffff' : node.kind === 'observer' ? '#ffcd79' : '#62dcf8'
  return (
    <group
      position={worldPosition}
      scale={selected ? 1.35 : 1}
      onClick={(e) => {
        e.stopPropagation()
        onSelect(selected ? null : node.id)
      }}
    >
      <mesh position={[0, 0.65, 0]}>
        <cylinderGeometry args={[0.06, 0.18, 1.3, 6]} />
        <meshStandardMaterial color="#a6b8bf" />
      </mesh>
      <mesh position={[0, 1.35, 0]}>
        <sphereGeometry args={[0.15, 10, 8]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
        <ringGeometry args={[0.42, 0.53, 32]} />
        <meshBasicMaterial color={color} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}
