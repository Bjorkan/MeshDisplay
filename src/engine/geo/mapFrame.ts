import {MercatorCoordinate} from 'maplibre-gl'
import * as THREE from 'three'

/** Shared Mercator frame, in local metre-scale units, with Y pointing up. */
export function localFrame(lon: number, lat: number) {
  const origin = MercatorCoordinate.fromLngLat([lon, lat])
  const unit = origin.meterInMercatorCoordinateUnits()
  const transform = new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y, 0)
    .scale(new THREE.Vector3(unit, -unit, unit))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
  return {
    transform,
    point(lng: number, latitude: number, height: number) {
      const p = MercatorCoordinate.fromLngLat([lng, latitude], height)
      return new THREE.Vector3((p.x - origin.x) / unit, p.z / unit, (p.y - origin.y) / unit)
    },
    scale(lng: number, latitude: number) {
      return MercatorCoordinate.fromLngLat([lng, latitude]).meterInMercatorCoordinateUnits() / unit
    },
  }
}

// Distance along the optical axis, with MapLibre's 512-pixel Mercator world at zoom zero.
export function cameraRangeAtZoom(
  latitude: number,
  viewportHeight: number,
  fovDegrees: number,
  zoom: number,
) {
  const focalPixels = viewportHeight / (2 * Math.tan((fovDegrees * Math.PI) / 360))
  const metresPerWorld =
    1 / MercatorCoordinate.fromLngLat([0, latitude]).meterInMercatorCoordinateUnits()
  return (focalPixels * metresPerWorld) / (512 * 2 ** zoom)
}
