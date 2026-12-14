import {useMemo} from 'react'
import * as THREE from 'three'
import {SHADOW_BOUNDS_KM, SHADOW_MAP_SIZE, type LightingPreset} from './lighting'

/**
 * Gradient sky dome matched to the fog color, plus the preset sun and
 * hemisphere rig. The dome is BackSide and fog-exempt so the horizon
 * always melts into the fog instead of clipping against it.
 */
export function Sky({
  preset,
  siteRadiusKm,
  shadows = true,
}: {
  preset: LightingPreset
  siteRadiusKm: number
  shadows?: boolean
}) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          topColor: {value: new THREE.Color(preset.skyZenith)},
          bottomColor: {value: new THREE.Color(preset.skyHorizon)},
          offset: {value: 0},
          exponent: {value: 0.9},
        },
        vertexShader: /* glsl */ `
          varying vec3 vWorldPosition;
          void main() {
            vec4 worldPosition = modelMatrix * vec4(position, 1.0);
            vWorldPosition = worldPosition.xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 topColor;
          uniform vec3 bottomColor;
          uniform float offset;
          uniform float exponent;
          varying vec3 vWorldPosition;
          void main() {
            float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
            float t = pow(max(h, 0.0), exponent);
            vec3 sky = mix(bottomColor, topColor, t);
            // Below the horizon: hold the fog color so ground haze blends.
            vec3 ground = mix(bottomColor, bottomColor * 0.55, clamp(-h * 3.0, 0.0, 1.0));
            gl_FragColor = vec4(h >= 0.0 ? sky : ground, 1.0);
          }
        `,
      }),
    [preset],
  )
  const r = siteRadiusKm
  return (
    <>
      <mesh material={material} scale={[r * 5, r * 5, r * 5]} renderOrder={-10}>
        <sphereGeometry args={[1, 32, 15]} />
      </mesh>
      <hemisphereLight args={[preset.hemiSky, preset.hemiGround, preset.hemiIntensity]} />
      <directionalLight
        position={preset.sunPosition}
        color={preset.sunColor}
        intensity={preset.sunIntensity}
        castShadow={shadows}
        shadow-mapSize={[SHADOW_MAP_SIZE, SHADOW_MAP_SIZE]}
        shadow-camera-left={-SHADOW_BOUNDS_KM}
        shadow-camera-right={SHADOW_BOUNDS_KM}
        shadow-camera-top={SHADOW_BOUNDS_KM}
        shadow-camera-bottom={-SHADOW_BOUNDS_KM}
        shadow-camera-near={1}
        shadow-camera-far={r * 4}
        shadow-bias={-0.0004}
        shadow-normalBias={0.05}
      />
    </>
  )
}
