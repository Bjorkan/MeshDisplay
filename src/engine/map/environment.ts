import {PowerLinesLayer, StreetFurnitureLayer} from 'maplibre-landmarks'

export const INFRASTRUCTURE = 'environment-infrastructure'

export function infrastructureLayers() {
  return {
    power: new PowerLinesLayer({
      id: 'environment-power',
      source: INFRASTRUCTURE,
      maxSupports: 400,
      streetLamps: {maxLamps: 500},
    }),
    furniture: new StreetFurnitureLayer({
      id: 'environment-furniture',
      source: INFRASTRUCTURE,
      maxPerKind: 100,
    }),
  }
}
