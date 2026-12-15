import * as THREE from 'three'

/** One camera-centred sky dome, with linear-colour horizon matching fog.
 * No cloud textures, additional tile downloads or lighting dependencies. */
export class MiniatureSky {
  private readonly horizon = new THREE.Color('#a4b0b8')
  private readonly zenith = new THREE.Color('#567eaa')
  private readonly day = new THREE.Color('#527fae')
  private readonly night = new THREE.Color('#101d35')
  private readonly material = new THREE.ShaderMaterial({
    uniforms: {horizon: {value: this.horizon}, zenith: {value: this.zenith}},
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    vertexShader: `
      varying vec3 vDirection;
      void main(){
        vDirection=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDirection;
      uniform vec3 horizon;
      uniform vec3 zenith;
      void main(){
        float altitude=max(0.0,normalize(vDirection).y);
        float blend=pow(smoothstep(0.0,0.78,altitude),0.72);
        gl_FragColor=vec4(mix(horizon,zenith,blend),1.0);
        #include <colorspace_fragment>
      }
    `,
  })
  private readonly mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), this.material)
  constructor(scene: THREE.Scene) {
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1000
    scene.add(this.mesh)
  }
  lighting(haze: THREE.Color, daylight: number) {
    this.horizon.copy(haze)
    this.zenith.copy(this.night).lerp(this.day, daylight)
  }
  update(camera: THREE.PerspectiveCamera) {
    this.mesh.position.copy(camera.position)
    this.mesh.scale.setScalar(camera.far * 0.9)
  }
  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}
/** At grazing angles the limited terrain cover must dissolve into the
 * horizon rather than expose the rectangular outer tile boundary. */
export function horizonFog(range: number, pitch: number) {
  const grazing = THREE.MathUtils.smoothstep((pitch * 180) / Math.PI, 45, 80)
  return {
    near: Math.max(20, range * THREE.MathUtils.lerp(3, 0.85, grazing)),
    far: Math.max(60, range * THREE.MathUtils.lerp(9, 2.1, grazing)),
  }
}
