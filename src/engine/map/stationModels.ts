import * as THREE from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

/** One shared, vertex-coloured mesh per silhouette. Dimensions are illustrative. */
export function stationModels() {
  const concrete = '#b7ac94'
  const steel = '#424e53'
  const enamel = '#e4e6d9'
  const orange = '#d86a32'
  const accent = '#217489'
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d)
  function part(geometry: THREE.BufferGeometry, color: string, x = 0, y = 0, z = 0) {
    geometry.translate(x, y, z)
    const rgb = new THREE.Color(color)
    const count = geometry.getAttribute('position').count
    const colors = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3)
    for (let i = 0; i < count; i++) colors.setXYZ(i, rgb.r, rgb.g, rgb.b)
    geometry.setAttribute('color', colors)
    return geometry
  }
  function model(parts: THREE.BufferGeometry[]) {
    const geometry = mergeGeometries(parts)
    for (const piece of parts) piece.dispose()
    return geometry
  }
  function footing(width: number) {
    return part(box(width, 0.1, width), concrete, 0, 0.045)
  }
  function beam(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    width: number,
    color: string,
  ) {
    const start = new THREE.Vector3(ax, ay, az)
    const end = new THREE.Vector3(bx, by, bz)
    const delta = end.clone().sub(start)
    const beam = box(width, delta.length(), width)
    beam.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()),
    )
    return part(beam, color, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2)
  }
  const tower = [footing(0.52)]
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      tower.push(beam(x * 0.17, 0.07, z * 0.17, x * 0.055, 0.82, z * 0.055, 0.045, steel))
      tower.push(beam(x * 0.17, 0.12, z * 0.17, -x * 0.11, 0.47, z * 0.11, 0.026, enamel))
    }
  tower.push(
    part(box(0.34, 0.09, 0.2), orange, 0, 0.78),
    part(box(0.055, 0.24, 0.055), enamel, 0, 0.92),
  )
  const repeater = model(tower)
  const dish = new THREE.ConeGeometry(0.22, 0.12, 8).rotateZ(-Math.PI / 2 - 0.55)
  const observer = model([
    footing(0.76),
    part(box(0.58, 0.32, 0.45), accent, 0, 0.25),
    part(box(0.65, 0.06, 0.51), enamel, 0, 0.43),
    part(box(0.07, 0.28, 0.07), steel, 0, 0.58),
    part(dish, enamel, 0, 0.74),
    beam(-0.02, 0.74, 0, 0.18, 0.89, 0, 0.027, orange),
  ])
  const room = model([
    footing(0.86),
    part(box(0.68, 0.45, 0.55), enamel, 0, 0.32),
    part(box(0.74, 0.08, 0.61), steel, 0, 0.58),
    part(box(0.2, 0.33, 0.03), accent, 0.13, 0.27, 0.28),
    part(box(0.23, 0.13, 0.2), accent, -0.13, 0.67),
    part(box(0.035, 0.32, 0.035), orange, 0.22, 0.77),
  ])
  const terminal = model([
    footing(0.43),
    part(box(0.12, 0.52, 0.12), steel, 0, 0.34),
    part(box(0.28, 0.26, 0.2), accent, 0, 0.63),
    part(box(0.035, 0.21, 0.035), enamel, 0.08, 0.83),
  ])
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.91,
    flatShading: true,
  })
  const selection = new THREE.MeshStandardMaterial({
    vertexColors: true,
    emissive: '#362917',
    roughness: 0.9,
  })
  return {
    mesh(kind: string, selected: boolean) {
      const geometry =
        kind === 'observer'
          ? observer
          : kind === 'room'
            ? room
            : kind === 'repeater'
              ? repeater
              : terminal
      return new THREE.Mesh(geometry, selected ? selection : material)
    },
    dispose() {
      for (const resource of [repeater, observer, room, terminal, material, selection])
        resource.dispose()
    },
  }
}
