import type {Link, LinkQuality} from './types'

export const QUALITY_WINDOW_MS = 24 * 60 * 60 * 1000
export const QUALITY_COLORS = [
  '#619e5b',
  '#a8b461',
  '#d8c05e',
  '#cf8a4c',
  '#c75d50',
  '#9c9b91',
] as const
export const QUALITY_LABELS = [
  '≥ +5',
  '0 to +5',
  '−5 to 0',
  '−10 to −5',
  '< −10',
  'Unknown',
] as const

export function qualityColor(snr: number | null | undefined): string {
  if (snr == null || !Number.isFinite(snr)) return QUALITY_COLORS[5]
  return QUALITY_COLORS[snr >= 5 ? 0 : snr >= 0 ? 1 : snr >= -5 ? 2 : snr >= -10 ? 3 : 4]
}

/** Persistent quality edges have no synthetic packet animation. */
export function linkTrafficTime(link: Link): number | null {
  return link.persistent ? (link.trafficAt ?? null) : link.time
}

export function qualityOpacity(quality: LinkQuality | undefined, now: number): number {
  if (!quality || quality.source === 'unknown') return 0.65
  const age = Math.max(0, now - quality.lastSeen)
  return age < 3600000 ? 0.96 : age < 6 * 3600000 ? 0.83 : 0.69
}
