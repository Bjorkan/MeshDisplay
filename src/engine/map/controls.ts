import type {IControl, Map as LibreMap} from 'maplibre-gl'

/** Let MapLibre own the control lifecycle while placing its native UI in our footer. */
export function mountFooterControl(map: LibreMap, native: IControl, host: HTMLElement) {
  let element: HTMLElement | undefined
  const control: IControl = {
    onAdd(instance) {
      element = native.onAdd(instance)
      return element
    },
    onRemove(instance) {
      native.onRemove(instance)
    },
  }
  map.addControl(control, 'bottom-right')
  if (element) host.append(element)
  return () => {
    if (map.hasControl(control)) map.removeControl(control)
  }
}
