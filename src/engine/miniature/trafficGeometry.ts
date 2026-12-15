import * as THREE from 'three'

export const RETRO_LINK_SEGMENTS = 12
export const RETRO_LINK_TRIANGLES = RETRO_LINK_SEGMENTS * 8 + 4
export const RETRO_LINK_WIDTH_PX = 4
export const RETRO_MAX_LINKS = 20

/** A capped, four-sided beam following a deliberately faceted arc. The
 * vertices store centreline positions and separate square-section offsets.
 * The shader adjusts the width without rebuilding geometry during zoom. */
export function retroLinkGeometry(curve: THREE.QuadraticBezierCurve3, maxHalfWidth: number) {
  const positions: number[] = []
  const offsets: number[] = []
  const colors: number[] = []
  const progress: number[] = []
  const points = curve.getSpacedPoints(RETRO_LINK_SEGMENTS)
  const rings = points.map((_, i) => {
    const tangent = curve.getTangentAt(i / RETRO_LINK_SEGMENTS).normalize()
    const right = tangent.clone().cross(new THREE.Vector3(0, 1, 0))
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0)
    right.normalize()
    const up = right.clone().cross(tangent).normalize()
    return [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ].map(([x, y]) => right.clone().multiplyScalar(x).addScaledVector(up, y))
  })
  const vertex = (ring: number, corner: number, shade: number) => {
    positions.push(...points[ring].toArray())
    offsets.push(...rings[ring][corner].toArray())
    colors.push(shade, shade, shade)
    progress.push(ring / RETRO_LINK_SEGMENTS)
  }
  const shades = [1, 0.72, 0.46, 0.82]
  for (let i = 0; i < RETRO_LINK_SEGMENTS; i++) {
    for (let face = 0; face < 4; face++) {
      const next = (face + 1) % 4
      const shade = shades[face]
      vertex(i, face, shade)
      vertex(i + 1, face, shade)
      vertex(i, next, shade)
      vertex(i, next, shade)
      vertex(i + 1, face, shade)
      vertex(i + 1, next, shade)
    }
  }
  for (const [ring, reverse] of [
    [0, false],
    [RETRO_LINK_SEGMENTS, true],
  ] as const) {
    for (const triangle of [
      [0, 1, 2],
      [0, 2, 3],
    ]) {
      for (const corner of reverse ? [...triangle].reverse() : triangle) vertex(ring, corner, 0.72)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('retroOffset', new THREE.Float32BufferAttribute(offsets, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('trafficProgress', new THREE.Float32BufferAttribute(progress, 1))
  geometry.computeBoundingSphere()
  if (geometry.boundingSphere) geometry.boundingSphere.radius += maxHalfWidth * Math.SQRT2
  return geometry
}

/** Preserve a readable approximately four CSS-pixel square beam at ordinary
 * viewing distances. Clamp in world units so short hops never become huge
 * bars. Lighting is baked into the four faces; no extra lights or shadows. */
export function retroLinkMaterial(viewportHeight: {value: number}, maxHalfWidth: number) {
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.retroViewportHeight = viewportHeight
    shader.uniforms.retroMaxHalfWidth = {value: maxHalfWidth}
    shader.vertexShader =
      'attribute vec3 retroOffset;\nuniform float retroViewportHeight;\nuniform float retroMaxHalfWidth;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float depth = max(0.0, -(modelViewMatrix * vec4(position, 1.0)).z);
        float halfWidth = clamp(
          ${RETRO_LINK_WIDTH_PX.toFixed(1)} * depth / max(1.0, projectionMatrix[1][1] * retroViewportHeight),
          1.5, retroMaxHalfWidth
        );
        transformed += retroOffset * halfWidth;
      `,
      )
  }
  material.customProgramCacheKey = () => 'miniature-retro-beam-v1'
  return material
}

export function linkHalfWidthLimit(distance: number): number {
  return Math.max(2, Math.min(160, distance * 0.06))
}
