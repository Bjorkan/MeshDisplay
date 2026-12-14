import {OrbitControls} from '@react-three/drei'
import {Canvas} from '@react-three/fiber'
import {useMemo, useRef} from 'react'
import * as THREE from 'three'
import {position, sampleGridHeight, TERRAIN_EXAGGERATION} from './geo/projection'
import {CameraDirector, useCameraDirector} from './camera/Director'
import {LabelProjection, NodeLabelLayer} from './labels/Labels'
import {Station} from './nodes/Station'
import {TerrainMesh} from './terrain/Terrain'
import {GeographicTerrain, groundYForNode, useGeographicWorld} from './terrain/GeographicWorld'
import {useTerrainGrid} from './terrain/useTerrain'
import {terrainRenderSource} from './terrain/readiness'
import {Arc} from './traffic/Arc'
import {Pulse} from './traffic/Pulse'
import type {Snapshot} from '../shared/types'

/**
 * Composition root for the geographic scene. Terrain, vector layers,
 * vegetation, atmosphere and the camera director plug in here as M2-M4 land;
 * this file stays free of geometry details.
 */
export function Scene({
  data,
  labels,
  traffic,
  orbit,
  selectedId,
  onSelect,
}: {
  data: Snapshot
  labels: boolean
  traffic: boolean
  orbit: boolean
  selectedId: string | undefined
  onSelect: (id: string | null) => void
}) {
  const r = data.site.radiusKm
  const terrain = useTerrainGrid(data.site)
  const geo = useGeographicWorld(data.site)
  const groundY = useMemo(() => {
    const heights = new Map<string, number>()
    for (const n of data.nodes) {
      let fallback = 0
      if (terrain.grid && n.lat !== null && n.lon !== null) {
        const h = sampleGridHeight(terrain.grid, terrain.bounds, n.lon, n.lat)
        fallback = ((h ?? 0) / 1000) * TERRAIN_EXAGGERATION
      }
      // Prefer the rendered tile surface so masts sit exactly on what the
      // camera sees; unknown tiles keep the legacy grid (or 0), never a guess.
      heights.set(
        n.id,
        geo.map ? groundYForNode(geo.map, geo.scaleK, n.lat, n.lon, fallback) : fallback,
      )
    }
    return heights
  }, [data.nodes, terrain, geo.map, geo.scaleK])
  const points = useMemo(
    () =>
      new Map(
        data.nodes.map((n) => {
          const [x, , z] = position(n, data.site)
          return [n.id, new THREE.Vector3(x, (groundY.get(n.id) ?? 0) + 1.3, z)]
        }),
      ),
    [data.nodes, data.site, groundY],
  )
  const elements = useRef(new Map<string, HTMLElement>())
  const director = useCameraDirector()
  const selectedPoint = selectedId ? points.get(selectedId) : undefined
  // data-terrain keeps the established contract ('ready' vs 'fallback') so
  // existing visual regression waits stay valid; data-geo exposes the new
  // tile-engine lifecycle separately.
  const source = terrainRenderSource(geo.enabled && geo.ready && geo.map !== null, !!terrain.grid)
  const terrainState = source === 'flat' ? 'fallback' : 'ready'
  const geoState = !geo.enabled ? 'disabled' : geo.ready ? 'ready' : 'loading'
  const geoStatus = geo.enabled && geo.error ? 'error' : geoState
  return (
    <div
      className="world"
      data-terrain={terrainState}
      data-geo={geoState}
      data-geo-status={geoStatus}
      data-terrain-source={source}
      data-geo-zoom={geo.zoom}
      data-geo-progress={geo.progress.toFixed(2)}
    >
      <Canvas
        camera={{position: [r * 0.65, r * 0.68, r * 0.75], fov: 48, near: 0.1, far: r * 12}}
        dpr={[1, 1.5]}
        onPointerMissed={() => onSelect(null)}
        fallback={<div className="loading">WebGL unavailable</div>}
      >
        <color attach="background" args={['#101e2b']} />
        <fog attach="fog" args={['#101e2b', r * 1.6, r * 4]} />
        <ambientLight intensity={1.1} />
        <directionalLight position={[30, 60, 15]} intensity={2} />
        {source === 'tiles' ? (
          <GeographicTerrain status={geo} />
        ) : terrain.grid ? (
          <TerrainMesh grid={terrain.grid} bounds={terrain.bounds} />
        ) : (
          <>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[r * 2.6, r * 2.6]} />
              <meshStandardMaterial color="#233a36" />
            </mesh>
            <gridHelper args={[r * 2.6, 26, '#496761', '#344f4b']} position={[0, 0.015, 0]} />
          </>
        )}
        {data.nodes.map((n) => (
          <Station
            key={n.id}
            node={n}
            site={data.site}
            groundY={groundY.get(n.id) ?? 0}
            selected={selectedId === n.id}
            onSelect={onSelect}
          />
        ))}
        {traffic &&
          data.links.slice(0, 60).map((l) => {
            const a = points.get(l.from),
              b = points.get(l.to)
            return a && b ? <Arc key={l.id} a={a} b={b} link={l} /> : null
          })}
        {traffic &&
          data.recent
            .filter(
              (event) =>
                !event.senderId &&
                data.generatedAt - event.time < 5000 &&
                points.has(event.observerId),
            )
            .slice(0, 30)
            .map((event) => <Pulse key={event.id} point={points.get(event.observerId)!} />)}
        <OrbitControls
          ref={(c) => {
            director.controls.current = c
          }}
          onStart={director.onStart}
          autoRotate={false}
          autoRotateSpeed={0.22}
          enableDamping
          minDistance={2}
          maxDistance={r * 3}
          maxPolarAngle={Math.PI / 2 - 0.05}
        />
        <CameraDirector
          director={director}
          focus={selectedPoint ?? null}
          orbit={orbit}
          siteRadiusKm={r}
        />
        {labels && <LabelProjection points={points} elements={elements.current} />}
      </Canvas>
      {labels && (
        <NodeLabelLayer
          nodes={data.nodes}
          elements={elements.current}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      )}
    </div>
  )
}
