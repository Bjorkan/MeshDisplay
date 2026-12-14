import type {StyleSpecification} from 'maplibre-gl'

export const DEM = 'elevation'
export const VECTOR = 'landscape'
export const EXAGGERATION = 1

export const DEM_URL =
  import.meta.env.VITE_MAP_DEM_URL || 'https://tiles.mapterhorn.com/tilejson.json'
export const VECTOR_URL =
  import.meta.env.VITE_MAP_VECTOR_URL || 'https://tiles.openfreemap.org/planet'

/** Original miniature-map palette; no satellite imagery or external glyph assets. */
export function landscapeStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      [DEM]: {
        type: 'raster-dem',
        url: DEM_URL,
        encoding: 'terrarium',
        tileSize: 512,
        attribution: '<a href="https://mapterhorn.com/attribution">Mapterhorn elevation</a>',
      },
      [VECTOR]: {
        type: 'vector',
        url: VECTOR_URL,
        attribution:
          '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a>',
      },
    },
    terrain: {source: DEM, exaggeration: EXAGGERATION},
    layers: [
      {id: 'ground', type: 'background', paint: {'background-color': '#a7bc86'}},
      {
        id: 'relief',
        type: 'hillshade',
        source: DEM,
        paint: {
          'hillshade-exaggeration': 0.45,
          'hillshade-shadow-color': '#485b44',
          'hillshade-highlight-color': '#e6e5bc',
        },
      },
      {
        id: 'forest',
        type: 'fill',
        source: VECTOR,
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'wood'],
        paint: {'fill-color': '#527b54', 'fill-opacity': 0.9},
      },
      {
        id: 'water',
        type: 'fill',
        source: VECTOR,
        'source-layer': 'water',
        paint: {'fill-color': '#629bb7'},
      },
      {
        id: 'roads',
        type: 'line',
        source: VECTOR,
        'source-layer': 'transportation',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']],
        ],
        paint: {
          'line-color': '#eee3c5',
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.4, 12, 1.8, 17, 5],
        },
      },
      {
        id: 'building-blocks',
        type: 'fill-extrusion',
        source: VECTOR,
        'source-layer': 'building',
        minzoom: 13,
        paint: {
          'fill-extrusion-color': '#e5d9c4',
          'fill-extrusion-height': ['max', 0, ['coalesce', ['get', 'render_height'], 6]],
          'fill-extrusion-base': ['max', 0, ['coalesce', ['get', 'render_min_height'], 0]],
          'fill-extrusion-opacity': 1,
        },
      },
    ],
  }
}
