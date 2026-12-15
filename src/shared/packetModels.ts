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

export type PacketPresentation = {packetDisplay?: 'auto' | 'pulse' | 'off'; packetSize?: number}
export function packetSizeM(value: number | undefined): number {
  return value != null && Number.isFinite(value) ? Math.min(12, Math.max(3, value)) : 6
}
