import * as THREE from 'three'

/** Two reusable archetypes, one material, vertex-coloured roofs.
 * Ground y=0, crown y=1, ridge along local z. */
export function buildingGeometry(roof: 'flat' | 'gable'): THREE.BufferGeometry {
  if (roof === 'flat') {
    const box = new THREE.BoxGeometry(1, 1, 1)
    box.translate(0, 0.5, 0)
    const normals = box.getAttribute('normal')
    const colors: number[] = []
    for (let i = 0; i < normals.count; i++) {
      colors.push(...(normals.getY(i) > 0.5 ? [0.65, 0.58, 0.48] : [1, 1, 1]))
    }
    box.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    return box
  }
  const a = [-0.5, 0, -0.5]
  const b = [0.5, 0, -0.5]
  const c = [0.5, 0, 0.5]
  const d = [-0.5, 0, 0.5]
  const e = [-0.5, 0.72, -0.5]
  const f = [0.5, 0.72, -0.5]
  const g = [0.5, 0.72, 0.5]
  const h = [-0.5, 0.72, 0.5]
  const r = [0, 1, -0.5]
  const t = [0, 1, 0.5]
  const positions: number[] = []
  const colors: number[] = []
  const wall = [1, 1, 1]
  const tile = [0.78, 0.43, 0.31]
  const tri = (p: number[], q: number[], s: number[], color = wall) => {
    positions.push(...p, ...q, ...s)
    colors.push(...color, ...color, ...color)
  }
  const quad = (p: number[], q: number[], s: number[], u: number[], color = wall) => {
    tri(p, q, s, color)
    tri(p, s, u, color)
  }
  quad(a, b, c, d)
  quad(a, e, f, b)
  quad(d, c, g, h)
  quad(a, d, h, e)
  quad(b, f, g, c)
  tri(e, r, f)
  tri(h, g, t)
  quad(e, h, t, r, tile)
  quad(f, r, t, g, tile)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  return geometry
}
