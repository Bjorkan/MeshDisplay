import * as THREE from 'three'
import {polygons, type RegionBoundary} from '../../shared/regionBoundaries'
import {local, type Frame} from './geometry'

/** Only draw border pieces for which terrain is resident. Keep map terrain
 * unchanged. Re-drape on terrain arrival and as the camera scale changes. */
export class RegionBorder {
  private readonly line = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: '#f4db87',
      fog: false,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
  )
  private key = ''
  private lastAt = -Infinity
  private segments: number[][] = []
  constructor(
    root: THREE.Scene,
    private frame: Frame,
    private height: (x: number, z: number) => number | null,
  ) {
    root.add(this.line)
  }
  update(boundaries: RegionBoundary[], range: number) {
    const now = performance.now()
    if (now - this.lastAt < 500) return
    this.lastAt = now
    const key = JSON.stringify(boundaries)
    if (key !== this.key) {
      this.key = key
      this.segments = []
      for (const b of boundaries)
        for (const polygon of polygons(b))
          for (const ring of polygon) {
            for (let i = 1; i < ring.length; i++) {
              const a = local(this.frame, ...ring[i - 1]),
                c = local(this.frame, ...ring[i])
              const count = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 250))
              for (let j = 0; j < count; j++)
                this.segments.push([
                  a[0] + ((c[0] - a[0]) * j) / count,
                  a[1] + ((c[1] - a[1]) * j) / count,
                  a[0] + ((c[0] - a[0]) * (j + 1)) / count,
                  a[1] + ((c[1] - a[1]) * (j + 1)) / count,
                ])
            }
          }
    }
    const vertices: number[] = []
    const lift = Math.max(5, Math.min(150, range / 1000))
    for (const [x, z, u, v] of this.segments) {
      const a = this.height(x, z),
        b = this.height(u, v)
      if (a !== null && b !== null) vertices.push(x, a + lift, z, u, b + lift, v)
    }
    this.line.geometry.dispose()
    this.line.geometry = new THREE.BufferGeometry().setAttribute(
      'position',
      new THREE.Float32BufferAttribute(vertices, 3),
    )
    this.line.visible = vertices.length > 0
  }
  dispose() {
    this.line.removeFromParent()
    this.line.geometry.dispose()
    this.line.material.dispose()
  }
}
