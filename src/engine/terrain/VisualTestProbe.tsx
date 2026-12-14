import {useThree} from '@react-three/fiber'
import {useEffect, useRef} from 'react'
import {Buildings, Roads, Vegetation, Water} from 'three-map-terrain'
import type {Mesh} from 'three'
import {
  collectLabelStates,
  evaluateProbeReport,
  updateCameraTracker,
  type CameraTracker,
  type LayerCounts,
  type ProbeReport,
} from '../../shared/readiness'
import type {GeographicStatus} from './GeographicWorld'

declare global {
  interface Window {
    meshDisplayVisualSample?: () => ProbeReport
  }
}

/**
 * Mounted only in a visual-test build (`import.meta.env.MODE ===
 * 'visual-test'`, see `src/shared/readiness.ts`). Samples the rendered
 * world on demand, after a frame, using the shared readiness contract. The
 * screenshot harness consumes this report verbatim and adds no thresholds
 * of its own.
 */
export function VisualTestProbe({geo}: {geo: GeographicStatus}) {
  const {camera, gl} = useThree()
  const tracker = useRef<CameraTracker>(null)
  useEffect(() => {
    const sample = (): ProbeReport => {
      const tiles = Object.values(geo.map?.tileCache ?? {})
      const terrainTiles = tiles.filter(
        (tile) => tile.loaded && tile.mesh.parent === geo.map?.terrain,
      ).length
      const layers: Record<string, LayerCounts> = {}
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
      const labelElements = [...document.querySelectorAll('.node-label')] as unknown as {
        style: {visibility: string; transform: string}
      }[]
      const labelStates = collectLabelStates(labelElements)
      const settled = updateCameraTracker(tracker.current, {
        frame: gl.info.render.frame,
        camera: camera.matrixWorld.toArray(),
      })
      tracker.current = settled.tracker
      return evaluateProbeReport({
        frame: gl.info.render.frame,
        camera: camera.matrixWorld.toArray(),
        terrainTiles,
        totalTiles: tiles.length,
        layers,
        labelStates,
        cameraSettled: settled.settled,
        error: geo.error,
        hasMap: geo.map !== null,
      })
    }
    window.meshDisplayVisualSample = sample
    return () => {
      delete window.meshDisplayVisualSample
    }
  }, [geo, camera, gl])
  return null
}
