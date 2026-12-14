import {Map as LibreMap, Marker, NavigationControl, setWorkerUrl} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {useEffect, useRef, useState} from 'react'
import {validMapCoordinate} from './geo/mapElevation'
import {DEM, VECTOR, landscapeStyle} from './map/style'
import {stationLayer, type StationView} from './map/stations'
import {visibleLabels} from './map/labels'
import {DEFAULT_DEM_URL, DEFAULT_VECTOR_URL, type MapConfig} from '../shared/mapConfig'

// MapLibre v6 needs an explicit bundled worker URL in Vite.
setWorkerUrl(workerUrl)

type Props = StationView & {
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
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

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
    let demContent = false
    const loggedErrors = new Set<string>()
    let demError = false
    let vectorError = false
    let disposed = false
    let hadTerrain = !mapConfig.terrainEnabled
    const timer = window.setTimeout(() => {
      if (!disposed && !hadTerrain) setStatus('fallback')
    }, 12000)
    const retry = window.setInterval(() => {
      if (!disposed && !hadTerrain) setAttempt((value) => value + 1)
    }, 20000)
    const updateStatus = () => {
      if (!map.getSource(DEM) || !map.getTerrain()) return
      const height = map.queryTerrainElevation(map.getCenter())
      const hasHeight = height !== null && Number.isFinite(height) && height !== 0
      map.getContainer().dataset.centerElevation = hasHeight ? String(height) : 'unavailable'
      if (demError) setStatus(demContent ? 'degraded' : 'fallback')
      else if (hasHeight) {
        if (!hadTerrain) map.triggerRepaint()
        hadTerrain = true
        setStatus(vectorError ? 'degraded' : 'ready')
      } else if (demContent) setStatus('partial')
    }
    map.on('sourcedata', (event) => {
      if (event.sourceId === DEM && event.sourceDataType === 'content') {
        demContent = true
        demError = false
      }
      if (event.sourceId === VECTOR && event.sourceDataType === 'content') vectorError = false
      updateStatus()
    })
    map.on('error', (event) => {
      const source = (event as {sourceId?: string}).sourceId
      const category = source ?? 'map'
      if (!loggedErrors.has(category)) {
        loggedErrors.add(category)
        console.warn(
          'Map display error',
          category,
          event.error.message.replace(/https?:\/\/\S+/g, '[provider URL]').slice(0, 240),
        )
      }
      if (source === DEM) demError = true
      else if (source === VECTOR) vectorError = true
      else if (!map.isStyleLoaded()) setStatus('fallback')
      updateStatus()
    })
    map.on('idle', updateStatus)
    map.on('moveend', () => {
      map.getContainer().dataset.cameraZoom = String(map.getZoom())
    })
    map.on('style.load', () => {
      if (disposed) return
      map.addLayer(
        stationLayer(
          {lat, lon, radiusKm, name: latest.current.data.site.name},
          () => latest.current,
          mapConfig,
          () => demContent,
        ),
      )
      setLoaded(true)
      updateStatus()
    })
    map.addControl(new NavigationControl({showCompass: true}), 'top-right')
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.clearInterval(retry)
      for (const {marker} of markers.current.values()) marker.remove()
      markers.current.clear()
      map.remove()
      mapRef.current = null
    }
  }, [lat, lon, radiusKm, attempt, mapConfig])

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
        const marker = new Marker({element: button, anchor: 'bottom'})
          .setLngLat([node.lon, node.lat])
          .addTo(map)
        entry = {marker, button}
        markers.current.set(node.id, entry)
      }
      entry.marker.setLngLat([node.lon, node.lat])
      entry.button.className = labels ? 'node-label' : 'map-station-dot'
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

  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !selectedId) return
    const node = latest.current.data.nodes.find((item) => item.id === selectedId)
    if (node?.lon == null || node.lat == null || !validMapCoordinate(node.lon, node.lat)) return
    const target = {center: [node.lon, node.lat] as [number, number], zoom: 15, pitch: 65}
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) map.jumpTo(target)
    else map.easeTo({...target, duration: 1800})
  }, [selectedId, loaded])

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
              <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> ·{' '}
              <a href="https://openmaptiles.org/">OpenMapTiles</a>
            </>
          ) : (
            mapConfig.vectorAttribution
          ))}
      </div>
    </div>
  )
}
