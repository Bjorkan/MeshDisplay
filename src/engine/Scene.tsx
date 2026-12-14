import {LandmarksLayer, setTheme, WaterLayer, RoofsLayer} from 'maplibre-landmarks'
import {createPortal} from 'react-dom'
import {
  Map as LibreMap,
  Marker,
  NavigationControl,
  type RasterDEMTileSource,
  type VectorTileSource,
  setWorkerUrl,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {useEffect, useRef, useState} from 'react'
import {renderedElevation, validMapCoordinate} from './geo/mapElevation'
import {DEM, RELIEF, VECTOR, landscapeStyle} from './map/style'
import {stationLayer, type StationView} from './map/stations'
import {cameraRangeAtZoom} from './geo/mapFrame'
import {visibleLabels} from './map/labels'
import {addWoodland} from './map/vegetation'
import {DEFAULT_DEM_URL, DEFAULT_VECTOR_URL, type MapConfig} from '../shared/mapConfig'

// MapLibre v6 needs an explicit bundled worker URL in Vite.
setWorkerUrl(workerUrl)

type Props = StationView & {
  creditsHost: HTMLDivElement | null
  mapConfig: MapConfig
  labels: boolean
  orbit: boolean
  onSelect: (id: string | null) => void
}

type TerrainStatus = 'disabled' | 'loading' | 'partial' | 'ready' | 'degraded' | 'fallback'

export function Scene(props: Props) {
  const {data, selectedId, labels, orbit, traffic, mapConfig} = props
  const {lat, lon, radiusKm} = data.site
  const host = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LibreMap | null>(null)
  const latest = useRef(props)
  latest.current = props
  const markers = useRef(new Map<string, {marker: Marker; button: HTMLButtonElement}>())
  const [status, setStatus] = useState<TerrainStatus>(
    mapConfig.terrainEnabled ? 'loading' : 'disabled',
  )
  const [loaded, setLoaded] = useState(false)
  const [landmarkCredit, setLandmarkCredit] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!host.current || !validMapCoordinate(lon, lat)) return
    setStatus(mapConfig.terrainEnabled ? 'loading' : 'disabled')
    setLoaded(false)
    setFailed(false)
    let map: LibreMap
    try {
      map = new LibreMap({
        container: host.current,
        style: landscapeStyle(mapConfig),
        center: [lon, lat],
        zoom: Math.max(5, Math.min(15, Math.log2(20000 / Math.max(1, radiusKm)))),
        hash: 'map',
        pitch: 55,
        bearing: -25,
        maxPitch: 75,
        renderWorldCopies: false,
        canvasContextAttributes: {antialias: true},
        attributionControl: false,
      })
    } catch {
      setFailed(true)
      setStatus('fallback')
      return
    }
    mapRef.current = map
    const loggedErrors = new Set<string>()
    const failedMetadata = new Set<string>()
    type FailedTile = {
      uses: number
      state: string
      tileID: {canonical: {x: number; y: number; z: number}}
    }
    const failedTiles = new Map<string, Set<FailedTile>>()
    const hasFailures = (id: string) => failedMetadata.has(id) || !!failedTiles.get(id)?.size

    let disposeWoodland: (() => void) | undefined
    let disposed = false
    let sampled = false
    let expired = false
    const updateStatus = () => {
      if (!mapConfig.terrainEnabled || !map.getSource(DEM)) return
      const height = renderedElevation(map, map.getCenter())
      map.getContainer().dataset.centerElevation = height === null ? 'unavailable' : String(height)
      if (height !== null) {
        sampled = true
        setStatus([DEM, RELIEF, VECTOR].some(hasFailures) ? 'degraded' : 'ready')
      } else if (expired || hasFailures(DEM)) {
        setStatus(sampled ? 'degraded' : 'fallback')
      } else {
        setStatus(sampled ? 'partial' : 'loading')
      }
    }
    const timer = window.setTimeout(() => {
      expired = true
      updateStatus()
    }, 12000)
    const retry = window.setInterval(() => {
      for (const id of failedMetadata) {
        const source = map.getSource<RasterDEMTileSource | VectorTileSource>(id)
        source?.setUrl(id === VECTOR ? mapConfig.vectorUrl : mapConfig.demUrl)
      }
      for (const [id, tiles] of failedTiles) {
        const retryIds = []
        for (const tile of tiles) {
          if (!tile.uses || tile.state === 'loaded') tiles.delete(tile)
          else if (tile.state === 'errored') retryIds.push(tile.tileID.canonical)
        }
        if (retryIds.length && map.getSource(id)) map.refreshTiles(id, retryIds)
      }
      updateStatus()
    }, 8000)
    map.on('sourcedata', (event) => {
      if (event.sourceDataType === 'metadata') failedMetadata.delete(event.sourceId)
      if (event.tile?.state === 'loaded') failedTiles.get(event.sourceId)?.delete(event.tile)
      updateStatus()
    })
    map.on('error', (event) => {
      const {sourceId: source, tile} = event as {sourceId?: string; tile?: FailedTile}
      const category = source ?? 'map'
      if (!loggedErrors.has(category)) {
        loggedErrors.add(category)
        console.warn(
          'Map display error',
          category,
          event.error.message.replace(/https?:\/\/\S+/g, '[provider URL]').slice(0, 240),
        )
      }
      if (source === DEM || source === RELIEF || source === VECTOR) {
        if (tile) {
          let tiles = failedTiles.get(source)
          if (!tiles) failedTiles.set(source, (tiles = new Set()))
          tiles.add(tile)
        } else failedMetadata.add(source)
      } else if (!map.isStyleLoaded()) setStatus('fallback')
      updateStatus()
    })
    const updateCamera = () => {
      const host = map.getContainer()
      host.dataset.cameraZoom = String(map.getZoom())
      host.dataset.cameraRange = String(
        cameraRangeAtZoom(
          map.getCenter().lat,
          host.clientHeight,
          map.getVerticalFieldOfView(),
          map.getZoom(),
        ),
      )
    }
    map.on('moveend', updateCamera)
    map.on('idle', () => {
      updateStatus()
      updateCamera()
      const host = map.getContainer()
      if (map.getZoom() >= 14 && map.getLayer('building-blocks')) {
        const x = host.clientWidth / 2
        const y = host.clientHeight / 2
        host.dataset.nearbyBuildings = String(
          map.queryRenderedFeatures(
            [
              [x - 100, y - 100],
              [x + 100, y + 100],
            ],
            {layers: ['building-blocks']},
          ).length,
        )
      } else delete host.dataset.nearbyBuildings
    })
    const addLayers = () => {
      if (disposed || map.getLayer('mesh-stations')) return
      if (mapConfig.vectorEnabled) {
        map.addLayer(
          new WaterLayer({
            id: 'water-3d',
            source: VECTOR,
            sourceLayer: 'water',
            minZoom: 12,
            maxTriangles: 50000,
            waves: 0,
          }),
          'roads',
        )
        map.addLayer(
          new RoofsLayer({
            id: 'building-roofs',
            source: VECTOR,
            extrusionLayer: 'building-blocks',
            fields: {height: 'render_height', min_height: 'render_min_height'},
            minZoom: 15,
            maxBuildings: 500,
          }),
        )
        disposeWoodland = addWoodland(map, mapConfig.terrainEnabled)
      }
      map.addLayer(
        stationLayer(
          {lat, lon, radiusKm, name: latest.current.data.site.name},
          () => latest.current,
          mapConfig,
        ),
      )
      if (mapConfig.vectorEnabled && mapConfig.landmarksUrl) {
        const layer = new LandmarksLayer({
          id: 'open-landmarks',
          baseUrl: mapConfig.landmarksUrl,
          channel: 'latest',
          replaceBuildings: ['building-blocks'],
          showFrom: 'catalogue',
          maxResident: 4,
          maxCached: 6,
          maxCacheBytes: 16 * 1024 * 1024,
          fadeMs: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300,
          onModelsChanged(models) {
            if (disposed) return
            map.getContainer().dataset.landmarkCount = String(models.length)
            const credit = models.length
              ? new DOMParser().parseFromString(layer.getAttribution(), 'text/html').body
                  .textContent
              : ''
            setLandmarkCredit(credit)
          },
          onError(_error, {stage}) {
            if (!disposed && !loggedErrors.has('landmarks-' + stage)) {
              loggedErrors.add('landmarks-' + stage)
              console.warn('Open Landmarks unavailable', stage)
            }
          },
        })
        map.addLayer(layer, 'mesh-stations')
      }
      setTheme(map, 'day', {sky: true})
      setLoaded(true)
      updateStatus()
    }
    map.on('style.load', addLayers)

    setLandmarkCredit('')
    map.addControl(new NavigationControl({showCompass: true}), 'top-right')
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.clearInterval(retry)
      for (const {marker} of markers.current.values()) marker.remove()
      markers.current.clear()
      disposeWoodland?.()
      for (const id of ['open-landmarks', 'mesh-stations', 'building-roofs', 'water-3d']) {
        if (map.getLayer(id)) map.removeLayer(id)
      }
      map.remove()
      mapRef.current = null
    }
  }, [lat, lon, radiusKm, mapConfig])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded) return
    const visible = new Set<string>()
    for (const node of data.nodes.slice(0, 500)) {
      if (node.lon === null || node.lat === null || !validMapCoordinate(node.lon, node.lat))
        continue
      visible.add(node.id)
      let entry = markers.current.get(node.id)
      if (!entry) {
        const button = document.createElement('button')
        button.type = 'button'
        button.addEventListener('click', (event) => {
          event.stopPropagation()
          latest.current.onSelect(latest.current.selectedId === node.id ? null : node.id)
        })
        const marker = new Marker({element: button, anchor: 'left', offset: [9, 0]})
          .setLngLat([node.lon, node.lat])
          .addTo(map)
        entry = {marker, button}
        markers.current.set(node.id, entry)
      }
      entry.marker.setLngLat([node.lon, node.lat])
      entry.button.classList.toggle('node-label', labels)
      entry.button.classList.toggle('map-station-dot', !labels)
      entry.button.textContent = labels ? node.name : '•'
      entry.button.setAttribute('aria-label', node.name)
      entry.button.setAttribute('aria-pressed', String(node.id === selectedId))
    }
    for (const [id, entry] of markers.current) {
      if (visible.has(id)) continue
      entry.marker.remove()
      markers.current.delete(id)
    }
    map.triggerRepaint()

    let frame = 0
    const layout = () => {
      frame = 0
      const candidates = Array.from(markers.current, ([id, {button}]) => {
        const {left, top, right, bottom} = button.getBoundingClientRect()
        return {id, left, top, right, bottom, priority: id === selectedId ? 1 : 0}
      })
      const shown = labels
        ? visibleLabels(candidates, map.getContainer().getBoundingClientRect())
        : new Set(markers.current.keys())
      for (const [id, {button}] of markers.current) {
        button.style.visibility = shown.has(id) ? '' : 'hidden'
      }
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(layout)
    }
    map.on('move', schedule)
    map.on('resize', schedule)
    map.on('idle', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      map.off('move', schedule)
      map.off('resize', schedule)
      map.off('idle', schedule)
    }
  }, [data, labels, selectedId, loaded, traffic])

  const selectedNode = data.nodes.find((item) => item.id === selectedId)
  const focusLat = selectedNode?.lat
  const focusLon = selectedNode?.lon
  useEffect(() => {
    const map = mapRef.current
    if (
      !map ||
      !loaded ||
      focusLat == null ||
      focusLon == null ||
      !validMapCoordinate(focusLon, focusLat)
    )
      return
    const zoom = Math.log2(
      cameraRangeAtZoom(
        focusLat,
        map.getContainer().clientHeight,
        map.getVerticalFieldOfView(),
        0,
      ) / 240,
    )
    const target = {center: [focusLon, focusLat] as [number, number], zoom, pitch: 55}
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) map.jumpTo(target)
    else map.easeTo({...target, duration: 1800})
  }, [selectedId, focusLat, focusLon, loaded])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !orbit || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const interval = window.setInterval(() => {
      if (!map.isMoving()) map.rotateTo(map.getBearing() + 1, {duration: 950})
    }, 1000)
    return () => window.clearInterval(interval)
  }, [orbit, loaded])

  return (
    <div className="world" data-terrain={status}>
      <div ref={host} className="map-host" />
      {failed && <div className="loading">WebGL unavailable</div>}
      {!validMapCoordinate(lon, lat) && <div className="loading">Invalid site coordinates</div>}
      {props.creditsHost &&
        createPortal(
          <>
            <div className="map-status" role="status">
              Terrain: {status}
            </div>
            <div className="map-credits">
              {mapConfig.terrainEnabled &&
                (mapConfig.demUrl === DEFAULT_DEM_URL ? (
                  <a href="https://mapterhorn.com/attribution">{mapConfig.demAttribution}</a>
                ) : (
                  mapConfig.demAttribution
                ))}
              {mapConfig.terrainEnabled && mapConfig.vectorEnabled && ' · '}
              {mapConfig.vectorEnabled &&
                (mapConfig.vectorUrl === DEFAULT_VECTOR_URL ? (
                  <>
                    <a href="https://openfreemap.org/">OpenFreeMap</a> ·{' '}
                    <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>{' '}
                    · <a href="https://openmaptiles.org/">OpenMapTiles</a>
                  </>
                ) : (
                  mapConfig.vectorAttribution
                ))}
              {landmarkCredit && (
                <>
                  {' '}
                  · <a href="https://open-landmarks.benmaps.fr/licenses/">{landmarkCredit}</a>
                </>
              )}
            </div>
          </>,
          props.creditsHost,
        )}
    </div>
  )
}
