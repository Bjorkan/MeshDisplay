import {localPosition, originAt} from 'maplibre-landmarks'
import {MercatorCoordinate} from 'maplibre-gl'
import {Vector3} from 'three'

/** Landmarks owns the projection. Correct the local metre scale at each
 * geographic anchor so even distant stations retain their exact DEM altitude.
 */
export function localFrame(lon: number, lat: number) {
  const origin = originAt([lon, lat])
  const scale = (lng: number, latitude: number) =>
    MercatorCoordinate.fromLngLat([lng, latitude]).meterInMercatorCoordinateUnits() / origin.scale
  return {
    origin,
    point(lng: number, latitude: number, height: number) {
      return new Vector3(...localPosition(origin, [lng, latitude], height * scale(lng, latitude)))
    },
    scale,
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
