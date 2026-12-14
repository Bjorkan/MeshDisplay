import {Line} from '@react-three/drei'
import {useFrame} from '@react-three/fiber'
import {useMemo, useRef} from 'react'
import * as THREE from 'three'
import type {Link} from '../../shared/types'

/**
 * Illustrative arc between two stations. An arc shows that a relationship
 * was observed; it is NOT a measured RF trajectory (docs/ROADMAP.md 9.1).
 * The marker travels once; neighbor evidence is static.
 */
export function Arc({
  a,
  b,
  link,
  focused,
  selectionActive,
}: {
  a: THREE.Vector3
  b: THREE.Vector3
  link: Link
  /** This arc touches the selected station. */
  focused: boolean
  /** A station is selected, so unfocused arcs step back. */
  selectionActive: boolean
}) {
  const curve = useMemo(
    () =>
      new THREE.QuadraticBezierCurve3(
        a,
        a
          .clone()
          .add(b)
          .multiplyScalar(0.5)
          .add(new THREE.Vector3(0, Math.max(1, a.distanceTo(b) * 0.18), 0)),
        b,
      ),
    [a, b],
  )
  const points = useMemo(() => curve.getPoints(32), [curve]),
    marker = useRef<THREE.Mesh>(null)
  const elapsed = useRef(0)
  useFrame((_, delta) => {
    elapsed.current += delta
    if (!marker.current) return
    marker.current.visible = elapsed.current <= 3.5
    marker.current.position.copy(curve.getPoint(Math.min(1, elapsed.current / 3.5)))
  })
  const neighbor = link.confidence === 'neighbor-report'
  const dimmed = selectionActive && !focused
  return (
    <group>
      <Line
        points={points}
        color={neighbor ? '#93a9b5' : link.confidence === 'inferred' ? '#ffc679' : '#63e1ff'}
        lineWidth={focused ? 2 : 1.5}
        dashed={link.confidence !== 'direct-advert'}
        dashSize={0.5}
        gapSize={0.4}
        transparent
        opacity={neighbor ? 0.3 : dimmed ? 0.22 : 0.85}
      />
      {!neighbor && (!selectionActive || focused) && (
        <mesh ref={marker}>
          <sphereGeometry args={[0.13, 8, 6]} />
          <meshBasicMaterial color="#fff" />
        </mesh>
      )}
    </group>
  )
}
