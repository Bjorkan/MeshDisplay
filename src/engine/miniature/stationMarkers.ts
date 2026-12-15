import * as THREE from 'three'

export const MARKER_SIZE_PX = 14
export const SELECTED_MARKER_SIZE_PX = 18
const colors: Record<string, string> = {
  repeater: '#a8ffae',
  observer: '#66efff',
  room: '#ffc471',
  room_server: '#ffc471',
  companion: '#d8bcff',
}

export function markerSize(selected: boolean) {
  return selected ? SELECTED_MARKER_SIZE_PX : MARKER_SIZE_PX
}

export function markerColor(kind: string, selected: boolean) {
  return selected ? '#fff5a8' : (colors[kind] ?? '#b8e3cc')
}

/** One screen-space point batch: chamfered voxel silhouette, light rim,
 * dark separation and a role-coloured core. No textures, lights, timers,
 * fog fade or fake activity. Keep ordinary terrain depth testing. */
export function createStationMarkerMaterial() {
  const material = new THREE.PointsMaterial({
    size: MARKER_SIZE_PX,
    sizeAttenuation: false,
    vertexColors: true,
    fog: false,
    toneMapped: false,
    depthTest: true,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float markerSize;\nattribute float markerOpacity;\nvarying float vMarkerOpacity;\n' +
      shader.vertexShader.replace(
        'gl_PointSize = size;',
        'gl_PointSize = size * markerSize / 14.0;\nvMarkerOpacity = markerOpacity;',
      )
    shader.fragmentShader =
      'varying float vMarkerOpacity;\n' +
      shader.fragmentShader.replace(
        '#include <map_particle_fragment>',
        `
      float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
      if (vMarkerOpacity <= 0.0 || noise >= vMarkerOpacity) discard;
      vec2 p = abs(gl_PointCoord - vec2(0.5));
      float edge = max(p.x, p.y);
      if (edge > 0.48 || p.x + p.y > 0.79) discard;
      // A contrasting light rim and dark outline read on both day and night terrain.
      if (edge > 0.39 || p.x + p.y > 0.66) {
        diffuseColor.rgb = vec3(0.48, 0.55, 0.56);
      } else if (edge > 0.27 || p.x + p.y > 0.48) {
        diffuseColor.rgb = vec3(0.012, 0.021, 0.025);
      }
      `,
      )
  }
  material.customProgramCacheKey = () => 'station-voxel-markers-v2'
  return material
}
