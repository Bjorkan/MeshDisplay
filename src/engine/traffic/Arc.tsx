import {Line} from '@react-three/drei'
import {useFrame} from '@react-three/fiber'
import {useMemo, useRef} from 'react'
import * as THREE from 'three'
import type {Link} from '../../shared/types'

/**
 * Illustrative arc between two stations. An arc shows that a relationship
 * was observed; it is NOT a measured RF trajectory (docs/ROADMAP.md 9.1).
 * Finite visual event lifecycles replace the current looping marker with M4.
 */
export function Arc({a, b, link}: {a: THREE.Vector3; b: THREE.Vector3; link: Link}) {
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
  useFrame(({clock}) => {
    if (marker.current) marker.current.position.copy(curve.getPoint((clock.elapsedTime * 0.28) % 1))
  })
  const neighbor = link.confidence === 'neighbor-report'
  return (
    <group>
      <Line
        points={points}
        color={neighbor ? '#93a9b5' : link.confidence === 'inferred' ? '#ffc679' : '#63e1ff'}
        lineWidth={1.5}
        dashed={link.confidence !== 'direct-advert'}
        dashSize={0.5}
        gapSize={0.4}
        transparent
        opacity={neighbor ? 0.35 : 0.85}
      />
      {!neighbor && (
        <mesh ref={marker}>
          <sphereGeometry args={[0.13, 8, 6]} />
          <meshBasicMaterial color="#fff" />
        </mesh>
      )}
    </group>
  )
}
