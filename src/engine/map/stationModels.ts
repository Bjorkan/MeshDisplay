import {StreetFurnitureLayer} from 'maplibre-landmarks'
import type {GeoJSONSource, Map as LibreMap} from 'maplibre-gl'
import {validMapCoordinate, renderedElevation} from '../geo/mapElevation'
import type {Node} from '../../shared/types'
import {symbolHeight} from './symbolHeight'

const SOURCE = 'mesh-station-models'
const FEED = 'mesh-station-model-feed'
const LAYER = 'mesh-station-model-layer'

/** Beacon coordinates and illustrative scale are data; Landmarks owns every mesh. */
export function stationModelFeatures(nodes: Node[], zoom: number, latitude: number) {
  const height = symbolHeight(zoom, latitude)
  return {
    type: 'FeatureCollection' as const,
    features: nodes.slice(0, 500).flatMap((node) => {
      if (node.lon == null || node.lat == null || !validMapCoordinate(node.lon, node.lat)) return []
      return [
        {
          type: 'Feature' as const,
          geometry: {type: 'Point' as const, coordinates: [node.lon, node.lat]},
          properties: {
            id: node.id,
            class: 'communication_tower',
            kind: node.kind,
            source_tags: JSON.stringify({height}),
          },
        },
      ]
    }),
  }
}

export function addStationModels(map: LibreMap, read: () => Node[], latitude: number) {
  if (map.getLayer(FEED)) map.removeLayer(FEED)
  if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  map.addSource(SOURCE, {
    type: 'geojson',
    maxzoom: 22,
    data: stationModelFeatures([], 0, latitude),
  })
  map.addLayer({
    id: FEED,
    type: 'circle',
    source: SOURCE,
    paint: {'circle-opacity': 0, 'circle-radius': 1},
  })
  const models = new StreetFurnitureLayer({
    id: LAYER,
    source: SOURCE,
    sourceLayer: '',
    kinds: ['communication_tower'],
    minZoom: 0,
    maxPerKind: 500,
    areas: false,
  })
  map.addLayer(models)
  let signature = ''
  const update = () => {
    if (!map.getSource(SOURCE)) return
    const bounds = map.getBounds()
    const nodes = read().filter((node) => {
      if (node.lon == null || node.lat == null || !validMapCoordinate(node.lon, node.lat))
        return false
      return (
        bounds.contains([node.lon, node.lat]) &&
        (!map.getTerrain() || renderedElevation(map, [node.lon, node.lat]) !== null)
      )
    })
    const data = stationModelFeatures(nodes, Math.round(map.getZoom() * 8) / 8, latitude)
    const next = JSON.stringify(data)
    if (signature === next) return
    signature = next
    map.getSource<GeoJSONSource>(SOURCE)?.setData(data)
  }
  const stats = () => {
    map.getContainer().dataset.stationCount = String(models.getStats().total)
  }
  map.on('idle', update)
  map.on('moveend', update)
  map.on('render', stats)
  update()
  return {
    update,
    dispose() {
      map.off('idle', update)
      map.off('moveend', update)
      map.off('render', stats)
      if (map.getLayer(LAYER)) map.removeLayer(LAYER)
      else models.onRemove(map)
      if (map.getLayer(FEED)) map.removeLayer(FEED)
      if (map.getSource(SOURCE)) map.removeSource(SOURCE)
    },
  }
}
