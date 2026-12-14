import {OrbitControls} from '@react-three/drei'
import {Canvas} from '@react-three/fiber'
import {useMemo, useRef} from 'react'
import * as THREE from 'three'
import {position, sampleGridHeight, TERRAIN_EXAGGERATION} from './geo/projection'
import {haversineDistanceM} from './geo/geographic'
import {Sky} from './atmosphere/Sky'
import {lightingPreset} from './atmosphere/lighting'
import {CameraDirector, useCameraDirector} from './camera/Director'
import {qualityDpr, qualityName, qualityShadows} from './camera/quality'
import {EdgeIndicators, LabelProjection, NodeLabelLayer} from './labels/Labels'
import {formatDistanceKm, labelPriority, type LabelPriority} from './labels/layout'
import {emitterY} from './nodes/anchors'
import {Station} from './nodes/Station'
import {TerrainMesh} from './terrain/Terrain'
import {GeographicTerrain, groundYForNode, useGeographicWorld} from './terrain/GeographicWorld'
import {isVisualTestBuild} from '../shared/readiness'
import {VisualTestProbe} from './terrain/VisualTestProbe'
import {useTerrainGrid} from './terrain/useTerrain'
import {Arc} from './traffic/Arc'
import {Pulse} from './traffic/Pulse'
import {liveEvents, markerFor} from '../shared/radio'
import {selectLinks} from './traffic/linkSelection'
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
  sky,
  quality,
  selectedId,
  onSelect,
}: {
  data: Snapshot
  labels: boolean
  traffic: boolean
  orbit: boolean
  sky: string
  quality: string
  selectedId: string | undefined
  onSelect: (id: string | null) => void
}) {
  const r = data.site.radiusKm
  const preset = useMemo(() => lightingPreset(sky), [sky])
  const qualityDprRange = useMemo(() => qualityDpr(qualityName(quality)), [quality])
  const shadowsOn = useMemo(() => qualityShadows(qualityName(quality)), [quality])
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
          return [
            n.id,
            new THREE.Vector3(x, emitterY({groundY: groundY.get(n.id) ?? 0}, n.kind), z),
          ]
        }),
      ),
    [data.nodes, data.site, groundY],
  )
  const elements = useRef(new Map<string, HTMLElement>())
  const edgeElements = useRef(new Map<string, HTMLElement>())
  const director = useCameraDirector()
  const selectedPoint = selectedId ? points.get(selectedId) : undefined
  const linkSelection = useMemo(
    () => selectLinks(data.links, selectedId, 80),
    [data.links, selectedId],
  )
  const events = useMemo(
    () => liveEvents(data.recent, data.generatedAt),
    [data.recent, data.generatedAt],
  )
  const relatedIds = useMemo(() => {
    const set = new Set<string>()
    for (const {link, focused} of linkSelection.visible) {
      if (!focused || !selectedId) continue
      set.add(link.from === selectedId ? link.to : link.from)
    }
    return set
  }, [linkSelection, selectedId])
  const activeIds = useMemo(() => {
    const set = new Set<string>()
    for (const e of data.recent) {
      set.add(e.observerId)
      if (e.senderId) set.add(e.senderId)
    }
    return set
  }, [data.recent])
  const priority = useMemo(() => {
    const map = new Map<string, LabelPriority>()
    for (const n of data.nodes)
      map.set(n.id, labelPriority(n.id, selectedId, relatedIds, activeIds))
    return map
  }, [data.nodes, selectedId, relatedIds, activeIds])
  const selectedNode = selectedId ? data.nodes.find((n) => n.id === selectedId) : undefined
  const distanceLabels = useMemo(() => {
    const map = new Map<string, string>()
    if (!selectedNode || selectedNode.lat === null || selectedNode.lon === null) return map
    for (const id of relatedIds) {
      const n = data.nodes.find((x) => x.id === id)
      if (!n || n.lat === null || n.lon === null) continue
      map.set(
        id,
        formatDistanceKm(
          haversineDistanceM(
            {lat: selectedNode.lat, lon: selectedNode.lon},
            {lat: n.lat, lon: n.lon},
          ),
        ),
      )
    }
    return map
  }, [data.nodes, relatedIds, selectedNode])
  // Render budget: priority order, selected always included.
  const labelNodes = useMemo(
    () =>
      [...data.nodes]
        .sort(
          (a, b) => (priority.get(a.id) ?? 3) - (priority.get(b.id) ?? 3) || (a.id < b.id ? -1 : 1),
        )
        .slice(0, 120),
    [data.nodes, priority],
  )
  const edgeNodes = useMemo(
    () => data.nodes.filter((n) => relatedIds.has(n.id)),
    [data.nodes, relatedIds],
  )
  // Idle tour waypoints: highest-priority stations, capped for dwell pacing.
  const tourTargets = useMemo(
    () =>
      labelNodes
        .slice(0, 8)
        .map((n) => points.get(n.id))
        .filter((p): p is THREE.Vector3 => p !== undefined),
    [labelNodes, points],
  )
  // data-terrain keeps the established contract ('ready' vs 'fallback') so
  // existing visual regression waits stay valid; data-geo exposes the new
  // tile-engine lifecycle separately.
  const terrainState = geo.ready || terrain.grid ? 'ready' : 'fallback'
  const geoState = !geo.map ? 'disabled' : geo.ready ? 'ready' : 'loading'
  return (
    <div
      className="world"
      data-terrain={terrainState}
      data-geo={geoState}
      data-geo-zoom={geo.zoom}
      data-geo-progress={geo.progress.toFixed(2)}
      data-hidden-links={linkSelection.hiddenCount}
    >
      <Canvas
        camera={{position: [r * 0.65, r * 0.68, r * 0.75], fov: 48, near: 0.02, far: r * 12}}
        dpr={qualityDprRange}
        shadows={shadowsOn}
        onPointerMissed={() => onSelect(null)}
        fallback={<div className="loading">WebGL unavailable</div>}
      >
        {isVisualTestBuild(import.meta.env.MODE) && <VisualTestProbe geo={geo} />}
        <fog attach="fog" args={[preset.fog, r * 1.6, r * 4.6]} />
        <Sky preset={preset} siteRadiusKm={r} shadows={shadowsOn} />
        {geo.map ? (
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
          linkSelection.visible.map(({link, focused}) => {
            const a = points.get(link.from),
              b = points.get(link.to)
            return a && b ? (
              <Arc
                key={link.id}
                a={a}
                b={b}
                link={link}
                event={markerFor(link, events.markers)}
                focused={focused}
                selectionActive={selectedId !== undefined}
              />
            ) : null
          })}
        {traffic &&
          events.pulses
            .filter((event) => points.has(event.observerId))
            .slice(0, 30)
            .map((event) => (
              <Pulse key={event.receptionId} event={event} point={points.get(event.observerId)!} />
            ))}
        <OrbitControls
          ref={(c) => {
            director.controls.current = c
          }}
          onStart={director.onStart}
          autoRotate={false}
          autoRotateSpeed={0.22}
          enableDamping
          minDistance={0.05}
          maxDistance={r * 3}
          maxPolarAngle={Math.PI / 2 - 0.05}
        />
        <CameraDirector
          director={director}
          focus={selectedPoint ?? null}
          orbit={orbit}
          siteRadiusKm={r}
          tourTargets={tourTargets}
        />
        {labels && (
          <LabelProjection
            points={points}
            elements={elements.current}
            edges={edgeElements.current}
            priority={priority}
            maxLabels={48}
          />
        )}
      </Canvas>
      {labels && (
        <>
          <NodeLabelLayer
            nodes={labelNodes}
            elements={elements.current}
            selectedId={selectedId}
            relatedIds={relatedIds}
            priority={priority}
            distanceLabels={distanceLabels}
            onSelect={onSelect}
          />
          <EdgeIndicators
            nodes={edgeNodes}
            elements={edgeElements.current}
            distanceLabels={distanceLabels}
          />
        </>
      )}
    </div>
  )
}
