import {
  CloudsLayer,
  FogLayer,
  RainLayer,
  SnowLayer,
  setTheme,
  type ModuleLayer,
  type TreesLayer,
} from 'maplibre-landmarks'
import type {Map as LibreMap} from 'maplibre-gl'
import type {Appearance} from '../../shared/appearance'

/** These are visual presets, not measured or forecast weather. */
export function weatherLayers(weather: Appearance['weather'], balanced = false): ModuleLayer[] {
  switch (weather) {
    case 'fog':
      return [
        new FogLayer({
          id: 'environment-fog',
          density: 0.55,
          coverage: 0.85,
          height: 120,
          slices: balanced ? 6 : 12,
          wind: {speed: 0},
        }),
      ]
    case 'cloudy':
      return [
        new CloudsLayer({
          id: 'environment-clouds',
          coverage: 0.45,
          steps: balanced ? 2 : 4,
          radius: 18000,
          flyThrough: false,
          shadows: 0.12,
          wind: {speed: 0},
        }),
      ]
    case 'rain':
      return [
        new RainLayer({
          id: 'environment-rain',
          intensity: 0.65,
          maxDrops: balanced ? 800 : 3000,
          lightning: false,
        }),
      ]
    case 'snow':
      return [
        new SnowLayer({
          id: 'environment-snow',
          intensity: 0.45,
          maxFlakes: balanced ? 400 : 1800,
          settle: 0,
        }),
      ]
    default:
      return []
  }
}

// Landmarks themes cover its 3D modules, not our original basemap paint colors.
const palettes = {
  day: ['#a5be82', '#c7bfaa', '#67865c', '#387fa1', '#285b77', '#eee3c5', '#fff1cb'],
  dawn: ['#b2a581', '#c8b29c', '#71816c', '#597c91', '#486474', '#eed7b6', '#ffd6ae'],
  dusk: ['#777c78', '#938b8e', '#495d61', '#41546f', '#343e57', '#c0a99b', '#e7aa94'],
  night: ['#243543', '#3c4755', '#182f36', '#152b42', '#1d354c', '#68737d', '#677d91'],
} as const

export function applyAppearance(
  map: LibreMap,
  trees: TreesLayer | undefined,
  appearance: Appearance,
) {
  setTheme(map, appearance.theme, {sky: true})
  const [ground, settlements, forest, water, shoreline, roads, relief] = palettes[appearance.theme]
  const winter = appearance.season === 'winter' || appearance.weather === 'snow'
  const snowGround = appearance.theme === 'night' ? '#526674' : '#cdd9d7'
  const paint = (
    id: string,
    property: 'background-color' | 'fill-color' | 'line-color' | 'hillshade-highlight-color',
    color: string,
  ) => {
    if (map.getLayer(id)) map.setPaintProperty(id, property, color)
  }
  paint('ground', 'background-color', winter ? snowGround : ground)
  paint('settlements', 'fill-color', settlements)
  paint('building-footprints', 'fill-color', settlements)
  paint('forest', 'fill-color', forest)
  paint('water', 'fill-color', water)
  paint('shoreline', 'line-color', shoreline)
  paint('roads', 'line-color', roads)
  paint('relief', 'hillshade-highlight-color', relief)
  // Native extrusion lighting follows the theme; also tone the wall palette so
  // night cannot retain the original bright daytime building colors.
  const wallColors = (
    {
      day: ['#e5d9bd', '#d7ad8d', '#c7c3bb'],
      dawn: ['#e5c4a4', '#d3a18a', '#b6b0ad'],
      dusk: ['#a08d8a', '#947b79', '#888a9b'],
      night: ['#475565', '#394958', '#536273'],
    } as const
  )[appearance.theme]
  // Detailed walls are owned by RoofsLayer (including tagged facade colors).
  if (map.getLayer('building-blocks')) {
    map.setPaintProperty('building-blocks', 'fill-extrusion-color', [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 6],
      4,
      wallColors[0],
      12,
      wallColors[1],
      30,
      wallColors[2],
    ])
  }
  // Native sky fog complements the volumetric layer in distant views.
  const sky = map.getSky()
  if (sky && appearance.weather === 'fog') {
    map.setSky({
      ...sky,
      'fog-color': appearance.theme === 'night' ? '#526474' : '#c9d4d8',
      'fog-ground-blend': 0.95,
      'horizon-fog-blend': 0.9,
    })
  } else if (sky && appearance.weather === 'clear') {
    map.setSky({...sky, 'fog-ground-blend': 0.8, 'horizon-fog-blend': 0.6})
  }
  trees?.setSnow(winter)
  trees?.setSeason(appearance.weather === 'snow' ? 'winter' : appearance.season)
  const host = map.getContainer()
  host.dataset.theme = appearance.theme
  host.dataset.season = appearance.season
  host.dataset.weather = appearance.weather
}

export function weatherParticles(layers: ModuleLayer[]) {
  return layers.reduce((count, layer) => {
    if (layer instanceof RainLayer) return count + layer.getStats().drops
    if (layer instanceof SnowLayer) return count + layer.getStats().flakes
    return count
  }, 0)
}
