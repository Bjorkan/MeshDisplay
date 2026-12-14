import {useThree} from '@react-three/fiber'
import {useEffect} from 'react'
import {Buildings, Roads, Vegetation, Water} from 'three-map-terrain'
import type {Mesh} from 'three'
import type {GeographicStatus} from './GeographicWorld'

/** Mounted only in a visual-test build. The harness samples on demand, after a rendered frame. */
export function VisualTestProbe({geo}: {geo: GeographicStatus}) {
  const {camera, gl} = useThree()
  useEffect(() => {
    const sample = () => {
      const tiles = Object.values(geo.map?.tileCache ?? {})
      const terrainTiles = tiles.filter(
        (tile) => tile.loaded && tile.mesh.parent === geo.map?.terrain,
      ).length
      const layers: Record<string, {features: number; meshes: number}> = {}
      for (const layer of geo.map?.layers ?? []) {
        if (!(
          layer instanceof Buildings ||
          layer instanceof Water ||
          layer instanceof Roads ||
          layer instanceof Vegetation
        ))
          continue
        let meshes = 0
        layer.group.traverse((object) => {
          const mesh = object as Mesh
          if (mesh.isMesh && mesh.geometry.getAttribute('position')?.count > 0) meshes++
        })
        layers[layer.group.name] = {features: layer.count, meshes}
      }
      return {
        frame: gl.info.render.frame,
        camera: camera.matrixWorld.toArray(),
        terrainTiles,
        terrainReady: terrainTiles > 0 && terrainTiles === tiles.length,
        layersSettled: geo.ready,
        error: geo.error,
        layers,
      }
    }
    const testWindow = window as Window & {meshDisplayVisualSample?: typeof sample}
    testWindow.meshDisplayVisualSample = sample
    return () => {
      delete testWindow.meshDisplayVisualSample
    }
  }, [geo, camera, gl])
  return null
}
