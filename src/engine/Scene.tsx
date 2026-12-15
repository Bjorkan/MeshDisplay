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
  getVersion,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {useEffect, useMemo, useRef, useState} from 'react'
import {renderedElevation, validMapCoordinate} from './geo/mapElevation'
import {DEM, RELIEF, VECTOR, landscapeStyle} from './map/style'
import {stationLayer, type StationView} from './map/stations'
import {stationLayout} from './map/stationLayout'
import {STATION_FOCUS_SCALE} from './map/stationModelCatalogue'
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
import {qualityProfiles} from '../shared/quality'
import {stationGeometrySignature} from './map/performance'
import {configureTerrainBudget} from './map/terrainBudget'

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
  const geometrySignature = useMemo(() => stationGeometrySignature(data.nodes), [data.nodes])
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
  const [reprTick, setReprTick] = useState(0)
  const [attributionHost, setAttributionHost] = useState<HTMLDivElement | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!host.current || !validMapCoordinate(lon, lat)) return
    setStatus(mapConfig.terrainEnabled ? 'loading' : 'disabled')
    setLoaded(false)
    setFailed(false)
    const quality = qualityProfiles[mapConfig.quality]
    let map: LibreMap
    try {
      map = new LibreMap({
        container: host.current,
        style: landscapeStyle(mapConfig),
        center: [lon, lat],
        zoom: Math.max(5, Math.min(15, Math.log2(32000 / Math.max(1, radiusKm)))),
        hash: 'map',
        pitch: Math.min(55, quality.maxPitch),
        bearing: -25,
        maxPitch: quality.maxPitch,
        // Avoid worker-side subdivision at every overzoomed level in the low-end profile.
        ...(mapConfig.quality === 'performance' ? {zoomLevelsToOverscale: 24} : {}),
        renderWorldCopies: false,
        pixelRatio: Math.min(window.devicePixelRatio || 1, quality.pixelRatio),
        canvasContextAttributes: {antialias: quality.antialias},
        attributionControl: false,
      })
    } catch {
      setFailed(true)
      setStatus('fallback')
      return
    }
    mapRef.current = map
    map.getContainer().dataset.quality = mapConfig.quality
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
    const configureTerrain = () => {
      const budget = configureTerrainBudget(
        getVersion(),
        map.terrain,
        map.painter.renderToTexture,
        quality.terrainDrapeSize,
      )
      const diagnostics = map.getContainer().dataset
      diagnostics.terrainDrapeSize = String(budget?.drapeSize ?? 0)
      diagnostics.terrainMeshSize = String(map.terrain?.meshSize ?? 0)
    }
    // setTerrain constructs the RTT renderer, then fires this event synchronously
    // before the next frame. It also fires when the style/context is restored.
    map.on('terrain', configureTerrain)
    configureTerrain()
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
        weather = quality.weather
          ? weatherLayers(appearance.weather, mapConfig.quality === 'balanced')
          : []
        for (const layer of weather) map.addLayer(layer, 'station-labels')
        weatherName = appearance.weather
      }
      applyAppearance(map, trees, quality.weather ? appearance : {...appearance, weather: 'clear'})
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
    let lastStatusUpdate = -Infinity
    map.on('sourcedata', (event) => {
      if (event.sourceDataType === 'metadata') failedMetadata.delete(event.sourceId)
      if (event.tile?.state === 'loaded') failedTiles.get(event.sourceId)?.delete(event.tile)
      if (event.sourceId === DEM && performance.now() - lastStatusUpdate >= 250) {
        lastStatusUpdate = performance.now()
        updateStatus()
      }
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
    let lastFrame = 0
    let slowFrames = 0
    let fastFrames = 0
    let lastScaleChange = -Infinity
    let scaleFrame = 0
    const maxPixelRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatio)
    const minPixelRatio = Math.min(maxPixelRatio, 0.75)
    // Sample only real movement, never long gaps while the demand-driven map is idle.
    if (mapConfig.quality !== 'quality') {
      map.on('movestart', () => {
        lastFrame = 0
      })
      map.on('render', () => {
        if (contextLost || !map.isMoving()) return
        const now = performance.now()
        if (lastFrame) {
          const elapsed = now - lastFrame
          if (elapsed > 50) {
            slowFrames++
            fastFrames = 0
          } else if (elapsed < 25) {
            fastFrames++
            slowFrames = Math.max(0, slowFrames - 1)
          } else {
            fastFrames = 0
          }
        }
        lastFrame = now
      })
      map.on('moveend', () => {
        lastFrame = 0
        const now = performance.now()
        if (contextLost || scaleFrame || now - lastScaleChange < 10000) return
        const current = map.getPixelRatio()
        const next =
          slowFrames >= 8
            ? Math.max(minPixelRatio, current - 0.125)
            : fastFrames >= 90
              ? Math.min(maxPixelRatio, current + 0.125)
              : current
        if (next === current) return
        slowFrames = 0
        fastFrames = 0
        lastScaleChange = now
        scaleFrame = requestAnimationFrame(() => {
          scaleFrame = 0
          if (disposed || contextLost || !map.style) return
          map.setPixelRatio(next)
          map.getContainer().dataset.pixelRatio = String(map.getPixelRatio())
        })
      })
    }
    map.getContainer().dataset.pixelRatio = String(map.getPixelRatio())
    let lastDiagnosticUpdate = -Infinity
    const updateDiagnostics = () => {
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
    }
    map.on('render', () => {
      const now = performance.now()
      if (now - lastDiagnosticUpdate < quality.diagnosticsMs) return
      lastDiagnosticUpdate = now
      updateDiagnostics()
    })
    // Single building system: the ordinary OpenFreeMap walls are the only
    // extruded buildings.
    const updateBuildings = () => {
      if (disposed || contextLost || !map.style || !map.getLayer('building-blocks')) return
      if (mapConfig.quality !== 'quality') return
      const host = map.getContainer()
      host.dataset.nearbyBuildings = String(
        map.queryRenderedFeatures({layers: ['building-blocks']}).length,
      )
    }
    map.on('idle', () => {
      if (contextLost || !map.style || !map.getLayer('ground')) return
      updateStatus()
      updateCamera()
      updateDiagnostics()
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
      if (quality.tileLod) {
        const [levels, ratio] = quality.tileLod
        for (const id of [DEM, RELIEF, VECTOR]) {
          if (map.getSource(id)) map.setSourceTileLodParams(levels, ratio, id)
        }
      }
      if (mapConfig.vectorEnabled) {
        if (quality.water > 0) {
          waterLayer = new WaterLayer({
            id: 'water-3d',
            source: VECTOR,
            sourceLayer: 'water',
            minZoom: 10,
            maxTriangles: quality.water,
            waves: mapConfig.quality === 'quality' ? 0.15 : 0,
          })
          addCustom(waterLayer, 'roads')
        }
        if (quality.roofs > 0) {
          roofsLayer = new RoofsLayer({
            id: 'building-roofs',
            source: VECTOR,
            extrusionLayer: 'building-blocks',
            fields: {height: 'render_height', min_height: 'render_min_height'},
            minZoom: 15,
            maxBuildings: quality.roofs,
          })
          addCustom(roofsLayer)
        }
        if (quality.trees > 0 && mapConfig.woodlandUrl) {
          trees = woodlandLayer(quality.trees)
          addCustom(trees)
        }
        if (quality.infrastructure && mapConfig.infrastructureUrl) {
          const infrastructure = infrastructureLayers()
          power = infrastructure.power
          furniture = infrastructure.furniture
          addCustom(power)
          addCustom(furniture)
        }
      }
      stationModelsRef.current = addStationModels(
        map,
        () => latest.current.data.nodes,
        {lat, lon},
        {
          terrainEnabled: mapConfig.terrainEnabled,
          exaggeration: mapConfig.exaggeration,
          deferMovement: mapConfig.quality !== 'quality',
        },
        () => {
          if (!disposed) setReprTick((tick) => tick + 1)
        },
      )
      addCustom(
        stationLayer(
          {lat, lon, radiusKm, name: latest.current.data.site.name},
          () => latest.current,
          mapConfig,
        ),
      )
      if (mapConfig.vectorEnabled && quality.landmarks && mapConfig.landmarksUrl) {
        // Landmarks owns its attribution source; discard any stale copy restored with the style.
        if (map.getLayer('open-landmarks-attribution'))
          map.removeLayer('open-landmarks-attribution')
        if (map.getSource('open-landmarks-attribution'))
          map.removeSource('open-landmarks-attribution')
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
      disposeLabels = addStationLabels(
        map,
        (id) => {
          latest.current.onSelect(latest.current.selectedId === id ? null : id)
        },
        mapConfig.quality === 'quality',
      )
      if (mapConfig.vectorEnabled && quality.occlusion) {
        addCustom(new LabelOcclusion({labelLayers: ['map-places', 'map-pois'], maxLabels: 128}))
      }
      appearanceRef.current = updateAppearance
      updateAppearance(latest.current.appearance)
      updateStationLabels(
        map,
        latest.current.data.nodes,
        latest.current.selectedId,
        latest.current.labels,
        stationModelsRef.current?.getRepresentations(),
      )
      setLoaded(true)
      updateStatus()
      updateDiagnostics()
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
      diagnostics.terrainDrapeSize = '0'
      diagnostics.terrainMeshSize = '0'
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
        configureTerrain()
        if (map.style && map.getLayer('ground')) addLayers()
        else map.once('style.load', addLayers)
      })
    })

    map.addControl(new NavigationControl({showCompass: true}), 'top-right')
    return () => {
      disposed = true
      window.clearTimeout(timer)
      cancelAnimationFrame(scaleFrame)
      window.clearInterval(retry)
      map.off('terrain', configureTerrain)
      map.getCanvas().removeEventListener('webglcontextlost', beforeContextLoss, true)
      if (map.style) disposeLayers()
      map.remove()
      mapRef.current = null
    }
  }, [lat, lon, radiusKm, mapConfig])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.style || !loaded) return
    const update = () => {
      if (!map.style) return
      updateStationLabels(
        map,
        latest.current.data.nodes,
        selectedId,
        labels,
        stationModelsRef.current?.getRepresentations(),
      )
    }
    if (map.isZooming()) {
      map.once('moveend', update)
      return () => {
        map.off('moveend', update)
      }
    }
    update()
  }, [geometrySignature, labels, selectedId, loaded, reprTick])

  useEffect(() => {
    if (loaded) stationModelsRef.current?.update()
  }, [geometrySignature, loaded])

  useEffect(() => {
    if (loaded) mapRef.current?.triggerRepaint()
  }, [data.links, data.trafficEvents, traffic, loaded, props.packetDisplay, props.packetSize])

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
  const focusPosition = selectedId ? stationLayout(data.nodes).get(selectedId)?.coord : undefined
  const focusLat = focusPosition?.[1] ?? selectedNode?.lat
  const focusLon = focusPosition?.[0] ?? selectedNode?.lon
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
    const camera = new LngLat(focusLon, Math.max(-85, focusLat - 0.0016 * STATION_FOCUS_SCALE))
    const ground = map.queryTerrainElevation(destination) ?? 0
    const target = map.calculateCameraOptionsFromTo(
      camera,
      ground + 137 * STATION_FOCUS_SCALE,
      destination,
      ground,
    )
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
