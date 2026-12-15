import * as THREE from 'three'

/** Screen-door opacity retains correct depth and avoids transparent
 * instanced-mesh sorting. Geometry and materials belong to this batch. */
export class InstanceSpotlight {
  private readonly alpha: THREE.InstancedBufferAttribute
  private base = new Float32Array(0)
  private owners: string[] = []
  private lastKey = ''
  private animated: string | undefined
  private readonly matrix = new THREE.Matrix4()
  private readonly materials: THREE.Material[]

  constructor(private readonly mesh: THREE.InstancedMesh) {
    mesh.geometry = mesh.geometry.clone()
    this.alpha = new THREE.InstancedBufferAttribute(
      new Float32Array(mesh.instanceMatrix.count).fill(1),
      1,
    ).setUsage(THREE.DynamicDrawUsage)
    mesh.geometry.setAttribute('spotlightAlpha', this.alpha)
    this.materials = ([] as THREE.Material[]).concat(mesh.material).map((source) => {
      const material = source.clone()
      material.onBeforeCompile = (shader, renderer) => {
        source.onBeforeCompile(shader, renderer)
        shader.vertexShader =
          'attribute float spotlightAlpha;\nvarying float vSpotlightAlpha;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\nvSpotlightAlpha = spotlightAlpha;',
          )
        shader.fragmentShader =
          'varying float vSpotlightAlpha;\n' +
          shader.fragmentShader.replace(
            '#include <clipping_planes_fragment>',
            `
            #include <clipping_planes_fragment>
            float spotNoise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
            if (vSpotlightAlpha <= 0.0 || spotNoise >= vSpotlightAlpha) discard;
          `,
          )
      }
      material.customProgramCacheKey = () =>
        source.customProgramCacheKey() + ':station-spotlight-v1'
      return material
    })
    mesh.material = Array.isArray(mesh.material) ? this.materials : this.materials[0]
  }

  capture(owners: string[]) {
    this.owners = owners
    this.base = Float32Array.from(this.mesh.instanceMatrix.array.subarray(0, owners.length * 16))
    this.lastKey = ''
    this.animated = undefined
  }

  apply(keep: ReadonlySet<string>, others: number, jump?: {id: string; matrix: THREE.Matrix4}) {
    const key = others + ':' + [...keep].join(',')
    if (key !== this.lastKey) {
      this.lastKey = key
      for (let i = 0; i < this.owners.length; i++)
        this.alpha.setX(i, keep.has(this.owners[i]) ? 1 : others)
      this.alpha.needsUpdate = true
    }
    if (!jump && !this.animated) return
    let changed = false
    for (let i = 0; i < this.owners.length; i++) {
      const id = this.owners[i]
      if (id !== jump?.id && id !== this.animated) continue
      this.matrix.fromArray(this.base, i * 16)
      if (id === jump?.id) this.matrix.premultiply(jump.matrix)
      this.mesh.setMatrixAt(i, this.matrix)
      changed = true
    }
    this.animated = jump?.id
    if (changed) {
      this.mesh.instanceMatrix.needsUpdate = true
      this.mesh.frustumCulled = !jump && !!this.mesh.boundingSphere
    }
  }

  dispose() {
    this.mesh.geometry.dispose()
    for (const material of this.materials) material.dispose()
  }
}
