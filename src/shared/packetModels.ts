/** Payload codes from the approved packet_manifest.json and Beacon's
 * validated payloadType field. Never infer type from link confidence. */
const names = [
  'request',
  'response',
  'text',
  'ack',
  'advert',
  'group_text',
  'group_data',
  'anonymous_request',
  'path',
  'trace',
  'multipart',
  'control',
] as const
export function packetAssetName(payload: number | null | undefined): string {
  return (
    'packet_' +
    (payload === 15
      ? 'raw'
      : payload != null && Number.isInteger(payload) && payload >= 0 && payload < names.length
        ? names[payload]
        : 'unknown')
  )
}

export type PacketPresentation = {
  packetDisplay?: 'auto' | 'pulse' | 'off'
  packetSize?: number
  packetNames?: boolean
  publicChat?: boolean
  nodeReactions?: boolean
}
export function packetSizeM(value: number | undefined): number {
  return value != null && Number.isFinite(value) ? Math.min(12, Math.max(3, value)) : 6
}

/** Legacy URL values select peak apparent size, not physical radio metres. */
export function packetPeakPx(value: number | undefined): number {
  const size = packetSizeM(value)
  return size <= 6 ? 40 + ((size - 3) * 24) / 3 : 64 + ((size - 6) * 32) / 6
}

/** A smooth popcorn envelope, with the largest symbol halfway along the hop. */
export function packetPopScale(t: number): number {
  const progress = Math.max(0, Math.min(1, t))
  const rise = 1 - Math.abs(2 * progress - 1)
  return 0.22 + 0.78 * rise * rise * (3 - 2 * rise)
}

export function packetModelPresentation(
  value: number | undefined,
  pixelsPerMetre: number,
  t: number,
) {
  if (!Number.isFinite(pixelsPerMetre) || pixelsPerMetre <= 0) return null
  const peakPx = packetPeakPx(value)
  const peakM = Math.min(1600, peakPx / pixelsPerMetre)
  const factor = packetPopScale(t)
  return {
    sizeM: peakM * factor,
    extentPx: peakM * pixelsPerMetre * factor,
    // Decide from the peak, not the current envelope: don't switch from
    // pulse to model and back just because the packet is taking off.
    useModel: peakM * pixelsPerMetre >= Math.min(peakPx, 32),
  }
}
