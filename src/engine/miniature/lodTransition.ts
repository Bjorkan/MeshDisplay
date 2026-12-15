import type * as THREE from 'three'

export const LOD_FADE_MS = 220
export type FadeState = {value: number}
export type FadeMode = {value: number}

/** Complementary screen-door fade, not alpha blending. Both covers retain
 * normal depth testing, so terrain and buildings never become transparent
 * or fight each other at the same pixel. Only one cover owns each pixel.
 * Three's material shader hook keeps the original Lambert lighting. */
export function installLodFade(material: THREE.Material, progress: FadeState, mode: FadeMode) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.miniatureFade = progress
    shader.uniforms.miniatureFadeMode = mode
    shader.fragmentShader =
      'uniform float miniatureFade;\nuniform float miniatureFadeMode;\n' +
      shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `
        #include <clipping_planes_fragment>
        if (miniatureFadeMode != 0.0) {
          float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (miniatureFadeMode > 0.0 && noise >= miniatureFade) discard;
          if (miniatureFadeMode < 0.0 && noise < miniatureFade) discard;
        }
      `,
      )
  }
  material.customProgramCacheKey = () => 'miniature-lod-fade-v1'
}

export function fadeProgress(elapsed: number): number {
  const t = Math.max(0, Math.min(1, elapsed / LOD_FADE_MS))
  return t * t * (3 - 2 * t)
}
