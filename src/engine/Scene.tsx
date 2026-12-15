import {
  LandmarksLayer,
  LabelOcclusion,
  WaterLayer,
  RoofsLayer,
  type ModuleLayer,
  type TreesLayer,
  type PowerLinesLayer,
  type StreetFurnitureLayer,
} from 'maplibre-landmarks'
import {createPortal} from 'react-dom'
import {
  Map as LibreMap,
  LngLat,
  AttributionControl,
  FullscreenControl,
  NavigationControl,
  type RasterDEMTileSource,
  type VectorTileSource,
  setWorkerUrl,
  addProtocol,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {useEffect, useRef, useState} from 'react'
import {renderedElevation, validMapCoordinate} from './geo/mapElevation'
import {BUILDINGS, DETAIL_WALLS, DEM, RELIEF, VECTOR, landscapeStyle} from './map/style'
import {stationLayer, type StationView} from './map/stations'
import {addStationModels} from './map/stationModels'
import {cameraRangeAtZoom} from './geo/mapFrame'
import {addStationLabels, updateStationLabels} from './map/labels'
import {woodlandLayer} from './map/vegetation'
import {infrastructureLayers} from './map/environment'
import {Protocol} from 'pmtiles'
import {mountFooterControl} from './map/controls'
import {applyAppearance, weatherLayers, weatherParticles} from './map/appearance'
import type {Appearance} from '../shared/appearance'
import {type MapConfig} from '../shared/mapConfig'

// MapLibre v6 needs an explicit bundled worker URL in Vite.
setWorkerUrl(workerUrl)
addProtocol('pmtiles', new Protocol().tile)

type Props = StationView & {
  creditsHost: HTMLDivElement | null
  fullscreenHost: HTMLDivElement | null
  mapConfig: MapConfig
  appearance: Appearance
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
  const stationModelsRef = useRef<ReturnType<typeof addStationModels> | null>(null)
  const appearanceRef = useRef<((appearance: Appearance) => void) | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [status, setStatus] = useState<TerrainStatus>(
    mapConfig.terrainEnabled ? 'loading' : 'disabled',
  )
  const [loaded, setLoaded] = useState(false)
  const [attributionHost, setAttributionHost] = useState<HTMLDivElement | null>(null)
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
        zoom: Math.max(5, Math.min(15, Math.log2(32000 / Math.max(1, radiusKm)))),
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

    let waterLayer: WaterLayer | undefined
    let roofsLayer: RoofsLayer | undefined
    let trees: TreesLayer | undefined
    let power: PowerLinesLayer | undefined
    let furniture: StreetFurnitureLayer | undefined
    let disposeLabels: (() => void) | undefined
    let disposed = false
    let contextLost = false
    let rebuildAfterLoss = false
    // Third-party modules can request a frame after MapLibre has nulled its style.
    // Never schedule those frames while the native style is absent.
    const repaint = map.triggerRepaint.bind(map)
    map.triggerRepaint = () => {
      if (!disposed && map.style) repaint()
    }
    const customLayers: (ModuleLayer | LabelOcclusion)[] = []
    let weather: ModuleLayer[] = []
    let weatherName: Appearance['weather'] | undefined
    const removeWeather = () => {
      for (const layer of weather.splice(0).reverse()) {
        if (map.getLayer(layer.id)) map.removeLayer(layer.id)
        else layer.onRemove(map)
      }
      weatherName = undefined
    }
    const updateAppearance = (appearance: Appearance) => {
      if (disposed || contextLost) return
      if (weatherName !== appearance.weather) {
        removeWeather()
        weather = weatherLayers(appearance.weather)
        for (const layer of weather) map.addLayer(layer, 'station-labels')
        weatherName = appearance.weather
      }
      applyAppearance(map, trees, appearance)
    }
    const addCustom = (layer: ModuleLayer | LabelOcclusion, before?: string) => {
      map.addLayer(layer, before)
      customLayers.push(layer)
    }
    const disposeLayers = () => {
      appearanceRef.current = null
      removeWeather()
      disposeLabels?.()
      disposeLabels = undefined
      stationModelsRef.current?.dispose()
      stationModelsRef.current = null
      trees = undefined
      power = undefined
      furniture = undefined
      for (const layer of customLayers.splice(0).reverse()) {
        if (map.getLayer(layer.id)) map.removeLayer(layer.id)
        else layer.onRemove(map)
      }
      waterLayer = undefined
      roofsLayer = undefined
    }
    let sampled = false
    let expired = false
    const updateStatus = () => {
      if (contextLost || !map.style || !mapConfig.terrainEnabled || !map.getSource(DEM)) return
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
      if (contextLost || !map.style) return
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
      if (disposed || contextLost || !map.style) return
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
      if (source === BUILDINGS && map.getLayer('building-blocks')) {
        // Keep ordinary buildings when the optional detailed archive is unavailable.
        for (const id of DETAIL_WALLS)
          if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none')
        setWallsVisible('building-blocks', true)
        if (map.getLayer('building-roofs')) {
          map.removeLayer('building-roofs')
          const index = customLayers.findIndex((layer) => layer.id === 'building-roofs')
          if (index >= 0) customLayers.splice(index, 1)
          roofsLayer = undefined
        }
        map.getContainer().dataset.buildingsFallback = 'true'
      }
      if (source === DEM || source === RELIEF || source === VECTOR) {
        if (tile) {
          let tiles = failedTiles.get(source)
          if (!tiles) failedTiles.set(source, (tiles = new Set()))
          tiles.add(tile)
        } else failedMetadata.add(source)
      }
      updateStatus()
    })
    const updateCamera = () => {
      if (contextLost || !map.style || !map.getLayer('ground')) return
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
    map.on('render', () => {
      if (disposed || contextLost) return
      const diagnostics = map.getContainer().dataset
      const treeStats = trees?.getStats()
      diagnostics.treeCount = String(treeStats?.drawn ?? 0)
      diagnostics.treeScattered = String(treeStats?.scattered ?? 0)
      diagnostics.powerSupports = String(power?.getStats().supports ?? 0)
      diagnostics.powerSpans = String(power?.getStats().spans ?? 0)
      diagnostics.streetLamps = String(power?.getStats().lamps ?? 0)
      diagnostics.streetObjects = String(furniture?.getStats().total ?? 0)
      diagnostics.waterPieces = String(waterLayer?.getStats().pieces ?? 0)
      diagnostics.roofCount = String(roofsLayer?.getStats().buildings ?? 0)
      diagnostics.weatherParticles = String(weatherParticles(weather))
      diagnostics.weatherLayers = weather
        .filter((layer) => map.getLayer(layer.id))
        .length.toString()
      diagnostics.labelOcclusion = String(!!map.getLayer('label-occlusion'))
    })
    // Crossfade the ordinary walls instead of flipping visibility: hiding waits
    // for the 300ms opacity transition so zooming across 14 never pops.
    let buildingsFade: number | undefined
    const setWallsVisible = (id: string, show: boolean) => {
      if (disposed || contextLost || !map.style || !map.getLayer(id)) return
      if (show) {
        window.clearTimeout(buildingsFade)
        if (map.getLayoutProperty(id, 'visibility') !== 'visible')
          map.setLayoutProperty(id, 'visibility', 'visible')
        map.setPaintProperty(id, 'fill-extrusion-opacity', 1)
      } else {
        if (map.getLayoutProperty(id, 'visibility') !== 'visible') return
        map.setPaintProperty(id, 'fill-extrusion-opacity', 0)
        window.clearTimeout(buildingsFade)
        buildingsFade = window.setTimeout(() => {
          if (
            !disposed &&
            map.style &&
            map.getLayer(id) &&
            map.getPaintProperty(id, 'fill-extrusion-opacity') === 0
          )
            map.setLayoutProperty(id, 'visibility', 'none')
        }, 320)
      }
    }
    const updateBuildings = () => {
      if (disposed || contextLost || !map.style || !map.getLayer('building-blocks')) return
      const host = map.getContainer()
      if (map.getZoom() < 14) {
        setWallsVisible('building-blocks', true)
        host.dataset.buildingsSource = 'openfreemap'
        delete host.dataset.nearbyBuildings
        delete host.dataset.detailedBuildingCount
        delete host.dataset.taggedRoofFeatures
        return
      }
      // At zoom 14+ the detailed archive replaces the ordinary walls; never
      // draw both systems at once. Readiness is the loaded source, not the
      // current viewport count, so a sparse tile cannot leave both visible.
      const detailed = DETAIL_WALLS.filter((id) => !!map.getLayer(id))
      const detailedCount = detailed.length
        ? map.queryRenderedFeatures({layers: detailed}).length
        : 0
      const ready =
        !!map.getSource(BUILDINGS) &&
        map.isSourceLoaded(BUILDINGS) &&
        host.dataset.buildingsFallback !== 'true'
      const visibility = ready ? 'none' : 'visible'
      setWallsVisible('building-blocks', visibility === 'visible')
      host.dataset.buildingsSource = ready ? 'overture' : 'openfreemap'
      host.dataset.nearbyBuildings = String(
        ready || !detailed.length
          ? detailedCount
          : map.queryRenderedFeatures({layers: ['building-blocks']}).length,
      )
      host.dataset.detailedBuildingCount = String(detailedCount)
      if (map.getSource(BUILDINGS) && map.isSourceLoaded(BUILDINGS)) {
        const tagged = ['building', 'building_part'].flatMap((sourceLayer) =>
          map.querySourceFeatures(BUILDINGS, {sourceLayer}),
        )
        host.dataset.taggedRoofFeatures = String(
          tagged.filter(
            (feature) => feature.properties.roof_shape && feature.properties.roof_shape !== 'flat',
          ).length,
        )
      }
    }
    let lastBuildingUpdate = -Infinity
    map.on('render', () => {
      const now = performance.now()
      if (now - lastBuildingUpdate < 250) return
      lastBuildingUpdate = now
      updateBuildings()
    })
    map.on('moveend', updateBuildings)
    map.on('idle', () => {
      if (contextLost || !map.style || !map.getLayer('ground')) return
      updateStatus()
      updateCamera()
      updateBuildings()
    })
    const addLayers = () => {
      if (
        disposed ||
        contextLost ||
        !map.style ||
        (!rebuildAfterLoss && map.getLayer('mesh-stations'))
      )
        return
      rebuildAfterLoss = false
      disposeLayers()
      if (mapConfig.vectorEnabled) {
        waterLayer = new WaterLayer({
          id: 'water-3d',
          source: VECTOR,
          sourceLayer: 'water',
          minZoom: 10,
          maxTriangles: 50000,
          waves: 0.15,
        })
        addCustom(waterLayer, 'roads')
        roofsLayer = new RoofsLayer({
          id: 'building-roofs',
          source: mapConfig.buildingsUrl ? BUILDINGS : VECTOR,
          extrusionLayer: mapConfig.buildingsUrl ? [...DETAIL_WALLS] : 'building-blocks',
          ...(mapConfig.buildingsUrl
            ? {wallColors: true}
            : {fields: {height: 'render_height', min_height: 'render_min_height'}}),
          minZoom: 15,
          maxBuildings: 500,
        })
        addCustom(roofsLayer)
        if (mapConfig.woodlandUrl) {
          trees = woodlandLayer()
          addCustom(trees)
        }
        if (mapConfig.infrastructureUrl) {
          const infrastructure = infrastructureLayers()
          power = infrastructure.power
          furniture = infrastructure.furniture
          addCustom(power)
          addCustom(furniture)
        }
      }
      stationModelsRef.current = addStationModels(map, () => latest.current.data.nodes, lat)
      addCustom(
        stationLayer(
          {lat, lon, radiusKm, name: latest.current.data.site.name},
          () => latest.current,
          mapConfig,
        ),
      )
      if (mapConfig.vectorEnabled && mapConfig.landmarksUrl) {
        // Landmarks owns its attribution source; discard any stale copy restored with the style.
        if (map.getLayer('open-landmarks-attribution'))
          map.removeLayer('open-landmarks-attribution')
        if (map.getSource('open-landmarks-attribution'))
          map.removeSource('open-landmarks-attribution')
        const layer = new LandmarksLayer({
          id: 'open-landmarks',
          baseUrl: mapConfig.landmarksUrl,
          channel: 'latest',
          replaceBuildings: ['building-blocks', ...DETAIL_WALLS].filter((id) => !!map.getLayer(id)),
          showFrom: 'catalogue',
          maxResident: 4,
          maxCached: 6,
          maxCacheBytes: 16 * 1024 * 1024,
          fadeMs: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300,
          onModelsChanged(models) {
            if (disposed) return
            map.getContainer().dataset.landmarkCount = String(models.length)
          },
          onError(_error, {stage}) {
            if (!disposed && !loggedErrors.has('landmarks-' + stage)) {
              loggedErrors.add('landmarks-' + stage)
              console.warn('Open Landmarks unavailable', stage)
            }
          },
        })
        addCustom(layer, 'mesh-stations')
      }
      disposeLabels = addStationLabels(map, lat, (id) => {
        latest.current.onSelect(latest.current.selectedId === id ? null : id)
      })
      if (mapConfig.vectorEnabled) {
        addCustom(new LabelOcclusion({labelLayers: ['map-places', 'map-pois'], maxLabels: 128}))
      }
      appearanceRef.current = updateAppearance
      updateAppearance(latest.current.appearance)
      updateStationLabels(
        map,
        latest.current.data.nodes,
        latest.current.selectedId,
        latest.current.labels,
      )
      // A fresh style reloads fresh wall layers as visible; never inherit a
      // sticky fallback flag or a double-wall flash from the previous style.
      // At zoom 14+ with a detailed archive, hide the ordinary walls
      // optimistically so only one building system ever draws.
      delete map.getContainer().dataset.buildingsFallback
      if (
        mapConfig.vectorEnabled &&
        mapConfig.buildingsUrl &&
        map.getLayer('building-blocks') &&
        map.getZoom() >= 14
      ) {
        for (const id of DETAIL_WALLS)
          if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible')
        map.setLayoutProperty('building-blocks', 'visibility', 'none')
        map.getContainer().dataset.buildingsSource = 'overture'
      }
      setLoaded(true)
      updateStatus()
      updateBuildings()
    }
    map.on('style.load', addLayers)
    // Capture the DOM loss event before MapLibre discards its native style. Dispose
    // custom modules while their layer/source handles are still valid so no old
    // renderer or asynchronous repaint callback survives into the restored context.
    const beforeContextLoss = () => {
      if (disposed) return
      contextLost = true
      rebuildAfterLoss = true
      if (map.style) disposeLayers()
    }
    map.getCanvas().addEventListener('webglcontextlost', beforeContextLoss, true)
    map.on('webglcontextlost', () => {
      if (disposed) return
      contextLost = true
      setLoaded(false)
      setStatus('fallback')
      // The capture listener detached modules before the native style was discarded.
      // Worker restart events may be synthetic; the restore hook handles those too.
      rebuildAfterLoss = true
      appearanceRef.current = null
      // Do not let stale counts certify a successful restoration.
      const diagnostics = map.getContainer().dataset
      diagnostics.stationCount = '0'
      diagnostics.linkCount = '0'
      diagnostics.treeCount = '0'
      diagnostics.treeScattered = '0'
      diagnostics.roofCount = '0'
      diagnostics.waterPieces = '0'
      diagnostics.visibleLabels = ''
      diagnostics.centerElevation = 'unavailable'
      failedMetadata.clear()
      failedTiles.clear()
      sampled = false
      expired = false
    })
    map.on('webglcontextrestored', () => {
      if (disposed) return
      // Defer all layer mutations until MapLibre has completed native restoration.
      requestAnimationFrame(() => {
        if (disposed) return
        contextLost = false
        if (map.style && map.getLayer('ground')) addLayers()
        else map.once('style.load', addLayers)
      })
    })

    map.addControl(new NavigationControl({showCompass: true}), 'top-right')
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.clearTimeout(buildingsFade)
      window.clearInterval(retry)
      map.getCanvas().removeEventListener('webglcontextlost', beforeContextLoss, true)
      if (map.style) disposeLayers()
      map.remove()
      mapRef.current = null
    }
  }, [lat, lon, radiusKm, mapConfig])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.style || !loaded) return
    updateStationLabels(map, data.nodes, selectedId, labels)
    stationModelsRef.current?.update()
    map.triggerRepaint()
  }, [data, labels, selectedId, loaded, traffic])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !attributionHost) return
    return mountFooterControl(map, new AttributionControl({compact: false}), attributionHost)
  }, [attributionHost, lat, lon, radiusKm, mapConfig])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !props.fullscreenHost) return
    return mountFooterControl(
      map,
      new FullscreenControl({container: document.documentElement}),
      props.fullscreenHost,
    )
  }, [props.fullscreenHost, lat, lon, radiusKm, mapConfig])

  const {theme, weather: weatherPreset, season} = props.appearance
  useEffect(() => {
    if (loaded) appearanceRef.current?.({theme, weather: weatherPreset, season})
  }, [loaded, theme, weatherPreset, season])

  const selectedNode = data.nodes.find((item) => item.id === selectedId)
  const focusLat = selectedNode?.lat
  const focusLon = selectedNode?.lon
  useEffect(() => {
    const map = mapRef.current
    if (
      !map ||
      !map.style ||
      !loaded ||
      focusLat == null ||
      focusLon == null ||
      !validMapCoordinate(focusLon, focusLat)
    )
      return
    const destination = new LngLat(focusLon, focusLat)
    const camera = new LngLat(focusLon, Math.max(-85, focusLat - 0.0016))
    const ground = map.queryTerrainElevation(destination) ?? 0
    const target = map.calculateCameraOptionsFromTo(camera, ground + 137, destination, ground)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) map.jumpTo(target)
    else map.easeTo({...target, duration: 1800})
  }, [selectedId, focusLat, focusLon, loaded])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !orbit || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const interval = window.setInterval(() => {
      if (map.style && !map.isMoving()) map.rotateTo(map.getBearing() + 1, {duration: 950})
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
              <div className="native-attribution" ref={setAttributionHost} />
            </div>
          </>,
          props.creditsHost,
        )}
    </div>
  )
}
