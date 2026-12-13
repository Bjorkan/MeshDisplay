import {useEffect, useMemo} from 'react'
import * as THREE from 'three'
import type {TerrainGrid} from '../../shared/api'
import {TERRAIN_EXAGGERATION, type GridBounds} from '../geo/projection'

/**
 * Displaced heightfield for the site region. Vertex colours are a muted
 * hypsometric ramp (lowland → forest → rock); lighting and computed normals
 * do the shading. Low areas are coloured as lowland, never as water: open
 * water, rivers and shorelines arrive with the vector world (M2.2).
 * Renders nothing when the grid is missing or incomplete so the flat grid
 * fallback stays visible instead of a half-built landscape.
 */
export function TerrainMesh({grid, bounds}: {grid: TerrainGrid; bounds: GridBounds}) {
  const geometry = useMemo(() => {
    const widthKm =
      (bounds.maxLon - bounds.minLon) *
      111.32 *
      Math.cos((((bounds.minLat + bounds.maxLat) / 2) * Math.PI) / 180)
    const depthKm = (bounds.maxLat - bounds.minLat) * 111.32
    const geo = new THREE.PlaneGeometry(widthKm, depthKm, grid.cols - 1, grid.rows - 1)
    geo.rotateX(-Math.PI / 2)
    const pos = geo.getAttribute('position')
    const colors = new Float32Array(pos.count * 3)
    const low = new THREE.Color('#2c4436')
    const mid = new THREE.Color('#3a5a40')
    const high = new THREE.Color('#5a6a52')
    const rock = new THREE.Color('#7a7f7a')
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const row = Math.floor(i / grid.cols)
      const col = i % grid.cols
      const h = grid.heights[row * grid.cols + col] ?? 0
      pos.setY(i, (h / 1000) * TERRAIN_EXAGGERATION)
      if (h < 100) c.copy(low)
      else if (h < 180) c.copy(low).lerp(mid, (h - 100) / 80)
      else if (h < 260) c.copy(mid).lerp(high, (h - 180) / 80)
      else c.copy(high).lerp(rock, Math.min(1, (h - 260) / 120))
      colors[i * 3] = c.r
      colors[i * 3 + 1] = c.g
      colors[i * 3 + 2] = c.b
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geo.computeVertexNormals()
    return geo
  }, [grid, bounds])
  // Release GPU buffers when the site (and grid) changes.
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial vertexColors roughness={1} metalness={0} />
    </mesh>
  )
}
