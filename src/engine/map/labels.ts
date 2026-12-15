import type {
  GeoJSONSource,
  Map as LibreMap,
  MapMouseEvent,
  SymbolLayerSpecification,
} from 'maplibre-gl'
import {validMapCoordinate} from '../geo/mapElevation'
import type {Node} from '../../shared/types'
import {familyForKind, labelHeightM} from './stationModelCatalogue'
import {stationLayout} from './stationLayout'
import type {StationRepresentation} from './stationModelCatalogue'

const SOURCE = 'mesh-station-labels'
const labelState = new WeakMap<LibreMap, {signature: string; labels: boolean}>()
export const LABEL_LAYER = 'station-labels'
export const MARKER_LAYER = 'station-markers'

export function stationFeatures(
  nodes: Node[],
  selectedId?: string,
  representation?: Map<string, StationRepresentation>,
) {
  const layout = stationLayout(nodes)
  return {
    type: 'FeatureCollection' as const,
    features: nodes
      .slice(0, 500)
      .sort((a, b) => a.id.localeCompare(b.id))
      .flatMap((node) => {
        if (node.lon == null || node.lat == null || !validMapCoordinate(node.lon, node.lat))
          return []
        const modelled = representation
          ? (representation.get(node.id) ?? 'marker') !== 'marker'
          : false
        // Associated observer nodes share their primary's anchor: no second
        // standalone marker, lower label priority so the primary name wins.
        const associated = node.kind === 'observer' && !!node.assoc
        const lift = labelHeightM(modelled ? familyForKind(node.kind) : null)
        return [
          {
            type: 'Feature' as const,
            id: node.id,
            geometry: {
              type: 'Point' as const,
              coordinates: layout.get(node.id)?.coord ?? [node.lon, node.lat],
            },
            properties: {
              nodeId: node.id,
              name: node.name,
              kind: node.kind,
              priority: node.id === selectedId ? 0 : associated ? 2 : 1,
              model: modelled ? 1 : 0,
              acc: associated ? 1 : 0,
              lift,
            },
          },
        ]
      }),
  }
}

/** Node names float just above the sculpture crown or dot marker at a fixed
 * world height; the dot markers sit at the ground anchor. Collision,
 * placement and hit testing stay native. */
export function stationLabelStyle(): SymbolLayerSpecification {
  return {
    id: LABEL_LAYER,
    type: 'symbol',
    source: SOURCE,
    layout: {
      'symbol-placement': 'point',
      'symbol-height-anchor': 'ground',
      'symbol-height-offset': ['get', 'lift'],
      'symbol-sort-key': ['get', 'priority'],
      'text-field': ['get', 'name'],
      'text-font': ['Arial', 'sans-serif'],
      'text-size': ['case', ['==', ['get', 'priority'], 0], 16, 12],
      'text-variable-anchor': ['bottom', 'right', 'left', 'top'],
      'text-radial-offset': 0.85,
      'text-pitch-alignment': 'viewport',
      'text-rotation-alignment': 'viewport',
      'text-padding': 9,
    },
    paint: {
      'text-color': [
        'case',
        ['==', ['get', 'priority'], 0],
        '#ffffff',
        ['match', ['get', 'kind'], 'observer', '#9be6ff', 'room', '#ffd799', '#e5f1f8'],
      ],
      'text-halo-color': '#101e2b',
      'text-halo-width': 2,
    },
  }
}

/** Dots mark stations without a visible sculpture. A modelled station hides
 * its dot while names are on (no sculpture/dot competition); with names off
 * the dots stay so every station remains selectable. Associated observers
 * never spawn a second marker at their primary's anchor. */
function markerFilter(labels: boolean): unknown {
  return labels
    ? ['all', ['!=', ['get', 'model'], 1], ['!=', ['get', 'acc'], 1]]
    : ['!=', ['get', 'acc'], 1]
}

/** Always-visible native glyphs distinguish the network from ordinary map labels. */
export function stationMarkerStyle(): SymbolLayerSpecification {
  const base = stationLabelStyle()
  const layout = {...base.layout}
  delete layout['text-variable-anchor']
  return {
    ...base,
    id: MARKER_LAYER,
    layout: {
      ...layout,
      'text-field': ['match', ['get', 'kind'], 'observer', '◆', 'room', '■', '●'],
      'text-size': ['case', ['==', ['get', 'priority'], 0], 28, 19],
      'text-radial-offset': 0,
      'text-anchor': 'center',
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: {
      'text-color': [
        'case',
        ['==', ['get', 'priority'], 0],
        '#fff5a8',
        ['match', ['get', 'kind'], 'observer', '#66efff', 'room', '#ffc471', '#a8ffae'],
      ],
      'text-halo-color': '#13232b',
      'text-halo-width': 2,
    },
  }
}

export function addStationLabels(
  map: LibreMap,
  onSelect: (id: string) => void,
  hover = true,
): () => void {
  labelState.delete(map)
  if (map.getLayer(LABEL_LAYER)) map.removeLayer(LABEL_LAYER)
  if (map.getLayer(MARKER_LAYER)) map.removeLayer(MARKER_LAYER)
  if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  map.addSource(SOURCE, {type: 'geojson', promoteId: 'nodeId', data: stationFeatures([])})
  map.addLayer(stationMarkerStyle())
  map.addLayer(stationLabelStyle())
  const click = (event: MapMouseEvent) => {
    const features = map.queryRenderedFeatures(event.point, {layers: [LABEL_LAYER, MARKER_LAYER]})
    const id = features[0]?.properties?.nodeId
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
  map.on('click', click)
  // Delegated mouseenter/leave invokes queryRenderedFeatures for pointer moves.
  // Avoid this cost on low-power profiles; click selection remains identical.
  if (hover) {
    map.on('mouseenter', MARKER_LAYER, enter)
    map.on('mouseleave', MARKER_LAYER, leave)
    map.on('mouseenter', LABEL_LAYER, enter)
    map.on('mouseleave', LABEL_LAYER, leave)
  }
  map.on('idle', stats)
  return () => {
    map.off('click', click)
    if (hover) {
      map.off('mouseenter', MARKER_LAYER, enter)
      map.off('mouseleave', MARKER_LAYER, leave)
      map.off('mouseenter', LABEL_LAYER, enter)
      map.off('mouseleave', LABEL_LAYER, leave)
    }
    map.off('idle', stats)
    labelState.delete(map)
    if (map.getLayer(LABEL_LAYER)) map.removeLayer(LABEL_LAYER)
    if (map.getLayer(MARKER_LAYER)) map.removeLayer(MARKER_LAYER)
    if (map.getSource(SOURCE)) map.removeSource(SOURCE)
  }
}

export function updateStationLabels(
  map: LibreMap,
  nodes: Node[],
  selectedId: string | undefined,
  labels: boolean,
  representation?: Map<string, StationRepresentation>,
) {
  const source = map.getSource<GeoJSONSource>(SOURCE)
  if (!source) return
  const features = stationFeatures(nodes, selectedId, representation)
  const signature = JSON.stringify(features)
  const previous = labelState.get(map)
  if (previous?.signature !== signature) source.setData(features)
  if (previous?.labels === labels) {
    labelState.set(map, {signature, labels})
    return
  }
  labelState.set(map, {signature, labels})
  if (map.getLayer(LABEL_LAYER)) {
    map.setLayoutProperty(LABEL_LAYER, 'text-field', labels ? ['get', 'name'] : '')
    map.getContainer().dataset.labelMode = labels ? 'names' : 'dots'
  }
  if (map.getLayer(MARKER_LAYER)) {
    map.setFilter(MARKER_LAYER, markerFilter(labels) as never)
  }
}
