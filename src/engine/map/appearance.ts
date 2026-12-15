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
export function weatherLayers(weather: Appearance['weather']): ModuleLayer[] {
  switch (weather) {
    case 'fog':
      return [
        new FogLayer({
          id: 'environment-fog',
          density: 0.25,
          coverage: 0.65,
          height: 45,
          slices: 12,
          wind: {speed: 0},
        }),
      ]
    case 'cloudy':
      return [
        new CloudsLayer({
          id: 'environment-clouds',
          coverage: 0.45,
          steps: 8,
          flyThrough: false,
          shadows: 0.18,
          wind: {speed: 0},
        }),
      ]
    case 'rain':
      return [
        new RainLayer({
          id: 'environment-rain',
          intensity: 0.45,
          maxDrops: 3000,
          lightning: false,
        }),
      ]
    case 'snow':
      return [
        new SnowLayer({
          id: 'environment-snow',
          intensity: 0.45,
          maxFlakes: 3000,
          settle: 0,
        }),
      ]
    default:
      return []
  }
}

export function applyAppearance(
  map: LibreMap,
  trees: TreesLayer | undefined,
  appearance: Appearance,
) {
  setTheme(map, appearance.theme, {sky: true})
  // Subtle native horizon haze in clear weather, without a second 3D fog layer.
  const sky = map.getSky()
  if (appearance.weather === 'clear' && sky) {
    map.setSky({...sky, 'fog-ground-blend': 0.8, 'horizon-fog-blend': 0.6})
  }
  trees?.setSeason(appearance.season, {durationMs: 0})
  trees?.setSnow(appearance.weather === 'snow' || appearance.season === 'winter')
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
