import type {StyleSpecification} from 'maplibre-gl'
import type {MapConfig} from '../../shared/mapConfig'
import {qualityProfiles} from '../../shared/quality'
import {WOODLAND} from './vegetation'
import {INFRASTRUCTURE} from './environment'

export const DEM = 'elevation'
export const RELIEF = 'relief-elevation'
export const VECTOR = 'landscape'

export const archiveSource = (url: string) => (url.endsWith('.pmtiles') ? 'pmtiles://' + url : url)

/** Original miniature-map palette; no satellite imagery or external glyph assets. */
export function landscapeStyle(config: MapConfig): StyleSpecification {
  const quality = qualityProfiles[config.quality]
  const style: StyleSpecification = {
    version: 8,
    light: {anchor: 'map', position: [1.35, 285, 42], color: '#fff3da', intensity: 0.48},
    sources: {
      [DEM]: {
        type: 'raster-dem',
        url: config.demUrl,
        encoding: 'terrarium',
        tileSize: 512,
        ...(quality.demMaxZoom === undefined ? {} : {maxzoom: quality.demMaxZoom}),
        attribution: config.demAttribution,
      },
      [RELIEF]: {
        type: 'raster-dem',
        url: config.demUrl,
        encoding: 'terrarium',
        tileSize: 512,
        attribution: config.demAttribution,
      },
      [VECTOR]: {
        type: 'vector',
        url: config.vectorUrl,
        ...(quality.vectorMaxZoom === undefined ? {} : {maxzoom: quality.vectorMaxZoom}),
        attribution: config.vectorAttribution,
      },
    },
    terrain: {source: DEM, exaggeration: config.exaggeration},
    layers: [
      {
        id: 'ground',
        type: 'background',
        paint: {
          'background-color': '#a5be82',
          'background-color-transition': {duration: 500, delay: 0},
        },
      },
      {
        id: 'settlements',
        type: 'fill',
        source: VECTOR,
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['residential', 'industrial', 'commercial', 'retail']],
        ],
        paint: {
          'fill-color': '#c7bfaa',
          'fill-opacity': 0.8,
          'fill-color-transition': {duration: 500, delay: 0},
        },
      },
      {
        id: 'forest',
        type: 'fill',
        source: VECTOR,
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'wood'],
        paint: {
          'fill-color': '#67865c',
          'fill-opacity': 0.9,
          'fill-color-transition': {duration: 500, delay: 0},
        },
      },
      {
        id: 'relief',
        type: 'hillshade',
        source: RELIEF,
        paint: {
          'hillshade-exaggeration': 0.85,
          'hillshade-illumination-anchor': 'map',
          'hillshade-illumination-direction': 300,
          'hillshade-shadow-color': '#263b32',
          'hillshade-highlight-color': '#fff1cb',
          'hillshade-highlight-color-transition': {duration: 500, delay: 0},
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: VECTOR,
        'source-layer': 'water',
        paint: {
          'fill-color': '#387fa1',
          'fill-antialias': true,
          'fill-color-transition': {duration: 500, delay: 0},
        },
      },
      {
        id: 'shoreline',
        type: 'line',
        source: VECTOR,
        'source-layer': 'water',
        paint: {
          'line-color': '#285b77',
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.5, 14, 1.5],
          'line-opacity': 0.8,
          'line-color-transition': {duration: 500, delay: 0},
        },
      },
      {
        id: 'roads',
        type: 'line',
        source: VECTOR,
        'source-layer': 'transportation',
        filter: [
          'in',
          ['get', 'class'],
          [
            'literal',
            [
              'motorway',
              'trunk',
              'primary',
              'secondary',
              'tertiary',
              'minor',
              'service',
              'residential',
            ],
          ],
        ],
        paint: {
          'line-color': '#eee3c5',
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.4, 12, 1.8, 17, 5],
          'line-color-transition': {duration: 500, delay: 0},
        },
      },
      {
        id: 'building-blocks',
        type: 'fill-extrusion',
        source: VECTOR,
        'source-layer': 'building',
        minzoom: quality.buildingZoom,
        paint: {
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['coalesce', ['get', 'render_height'], 6],
            4,
            '#e5d9bd',
            12,
            '#d7ad8d',
            30,
            '#c7c3bb',
          ],
          'fill-extrusion-height': ['max', 0, ['coalesce', ['get', 'render_height'], 6]],
          'fill-extrusion-base': ['max', 0, ['coalesce', ['get', 'render_min_height'], 0]],
          'fill-extrusion-opacity': 1,
          'fill-extrusion-color-transition': {duration: 500, delay: 0},
          'fill-extrusion-opacity-transition': {duration: 300, delay: 0},
        },
      },
    ],
  }
  if (config.vectorEnabled && config.quality === 'performance') {
    const buildings = style.layers.findIndex((layer) => layer.id === 'building-blocks')
    style.layers.splice(buildings, 1, {
      id: 'building-footprints',
      type: 'fill',
      source: VECTOR,
      'source-layer': 'building',
      minzoom: 13,
      paint: {'fill-color': '#c7bfaa', 'fill-antialias': false},
    })
  }
  if (config.vectorEnabled) {
    for (const [id, sourceLayer, minzoom] of [
      ['map-places', 'place', 10],
      ['map-pois', 'poi', 17],
    ] as const) {
      if (config.quality === 'performance' && id === 'map-pois') continue
      style.layers.push({
        id,
        type: 'symbol',
        source: VECTOR,
        'source-layer': sourceLayer,
        minzoom,
        filter:
          id === 'map-places'
            ? [
                'all',
                ['has', 'name'],
                ['in', ['get', 'class'], ['literal', ['city', 'town', 'village']]],
              ]
            : ['has', 'name'],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Arial', 'sans-serif'],
          'text-size': 11,
          'text-padding': 12,
          'symbol-placement': 'point',
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
        },
        paint: {
          'text-color': '#ecf1e5',
          'text-halo-color': '#34483e',
          'text-halo-width': 1.5,
          'text-color-transition': {duration: 500, delay: 0},
          'text-halo-color-transition': {duration: 500, delay: 0},
        },
      })
    }
  }
  if (config.quality === 'performance') {
    // Dense minor roads remain visible only in the higher fidelity profiles.
    const roads = style.layers.find((layer) => layer.id === 'roads')
    if (roads?.type === 'line') {
      roads.filter = [
        'in',
        ['get', 'class'],
        ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential']],
      ]
    }
  }
  if (!quality.hillshade) {
    delete style.sources[RELIEF]
    style.layers = style.layers.filter((layer) => !('source' in layer) || layer.source !== RELIEF)
  }
  if (!config.terrainEnabled) {
    delete style.terrain
    delete style.sources[DEM]
    delete style.sources[RELIEF]
    style.layers = style.layers.filter((layer) => !('source' in layer) || layer.source !== RELIEF)
  }
  if (!config.vectorEnabled) {
    delete style.sources[VECTOR]
    style.layers = style.layers.filter((layer) => !('source' in layer) || layer.source !== VECTOR)
  }
  if (config.vectorEnabled && quality.trees > 0 && config.woodlandUrl) {
    style.sources[WOODLAND] = {
      type: 'vector',
      url: archiveSource(config.woodlandUrl),
      attribution: 'Protomaps · © OpenStreetMap contributors',
    }
    style.layers.push({
      id: 'woodland-source',
      type: 'fill',
      source: WOODLAND,
      'source-layer': 'landuse',
      minzoom: 13,
      paint: {'fill-opacity': 0},
    })
  }
  if (config.vectorEnabled && quality.infrastructure && config.infrastructureUrl) {
    style.sources[INFRASTRUCTURE] = {
      type: 'vector',
      url: archiveSource(config.infrastructureUrl),
      attribution: '© OpenStreetMap contributors · Overture Maps Foundation',
    }
    style.layers.push({
      id: 'infrastructure-source',
      type: 'line',
      source: INFRASTRUCTURE,
      'source-layer': 'infrastructure',
      minzoom: 14,
      paint: {'line-opacity': 0},
    })
  }
  return style
}
