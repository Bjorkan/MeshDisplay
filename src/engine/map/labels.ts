import type {GeoJSONSource, Map as LibreMap, SymbolLayerSpecification} from 'maplibre-gl'
import {validMapCoordinate} from '../geo/mapElevation'
import type {Node} from '../../shared/types'
import {symbolHeight} from './symbolHeight'

const SOURCE = 'mesh-station-labels'
export const LABEL_LAYER = 'station-labels'

export function stationFeatures(nodes: Node[], selectedId?: string) {
  return {
    type: 'FeatureCollection' as const,
    features: nodes.slice(0, 500).flatMap((node) => {
      if (node.lon == null || node.lat == null || !validMapCoordinate(node.lon, node.lat)) return []
      return [
        {
          type: 'Feature' as const,
          id: node.id,
          geometry: {type: 'Point' as const, coordinates: [node.lon, node.lat]},
          properties: {
            nodeId: node.id,
            name: node.name,
            kind: node.kind,
            priority: node.id === selectedId ? 0 : 1,
          },
        },
      ]
    }),
  }
}

/** Native symbol placement, terrain offset, font rendering and collision detection. */
export function stationLabelStyle(latitude: number): SymbolLayerSpecification {
  const heights = Array.from({length: 45}, (_, i) => i / 2).flatMap((zoom) => [
    zoom,
    1.12 * symbolHeight(zoom, latitude),
  ])
  return {
    id: LABEL_LAYER,
    type: 'symbol',
    source: SOURCE,
    layout: {
      'symbol-placement': 'point',
      'symbol-height-anchor': 'ground',
      'symbol-height-offset': ['interpolate', ['linear'], ['zoom'], ...heights],
      'symbol-sort-key': ['get', 'priority'],
      'text-field': ['get', 'name'],
      'text-font': ['Arial', 'sans-serif'],
      'text-size': 13,
      'text-variable-anchor': ['bottom', 'right', 'left', 'top'],
      'text-radial-offset': 0.25,
      'text-pitch-alignment': 'viewport',
      'text-rotation-alignment': 'viewport',
      'text-padding': 3,
    },
    paint: {
      'text-color': [
        'case',
        ['==', ['get', 'priority'], 0],
        '#ffffff',
        ['match', ['get', 'kind'], 'observer', '#9be6ff', 'room', '#ffd799', '#e5f1f8'],
      ],
      'text-halo-color': '#101e2b',
      'text-halo-width': 1.5,
    },
  }
}

export function addStationLabels(
  map: LibreMap,
  latitude: number,
  onSelect: (id: string) => void,
): () => void {
  if (map.getLayer(LABEL_LAYER)) map.removeLayer(LABEL_LAYER)
  if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  map.addSource(SOURCE, {type: 'geojson', promoteId: 'nodeId', data: stationFeatures([])})
  map.addLayer(stationLabelStyle(latitude))
  const click = (event: {features?: {properties?: {nodeId?: unknown}}[]}) => {
    const id = event.features?.[0]?.properties?.nodeId
    if (typeof id === 'string') onSelect(id)
  }
  const enter = () => {
    map.getCanvas().style.cursor = 'pointer'
  }
  const leave = () => {
    map.getCanvas().style.cursor = ''
  }
  const stats = () => {
    const host = map.getContainer()
    const ids = map
      .queryRenderedFeatures(undefined, {layers: [LABEL_LAYER]})
      .map((f) => f.properties.nodeId as unknown)
      .filter((id): id is string => typeof id === 'string')
    host.dataset.visibleLabels = [...new Set(ids)].join(',')
  }
  map.on('click', LABEL_LAYER, click)
  map.on('mouseenter', LABEL_LAYER, enter)
  map.on('mouseleave', LABEL_LAYER, leave)
  map.on('idle', stats)
  return () => {
    map.off('click', LABEL_LAYER, click)
    map.off('mouseenter', LABEL_LAYER, enter)
    map.off('mouseleave', LABEL_LAYER, leave)
    map.off('idle', stats)
    if (map.getLayer(LABEL_LAYER)) map.removeLayer(LABEL_LAYER)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  }
}

export function updateStationLabels(
  map: LibreMap,
  nodes: Node[],
  selectedId: string | undefined,
  labels: boolean,
) {
  map.getSource<GeoJSONSource>(SOURCE)?.setData(stationFeatures(nodes, selectedId))
  if (map.getLayer(LABEL_LAYER)) {
    map.setLayoutProperty(LABEL_LAYER, 'text-field', labels ? ['get', 'name'] : '•')
    map.getContainer().dataset.labelMode = labels ? 'names' : 'dots'
  }
}
