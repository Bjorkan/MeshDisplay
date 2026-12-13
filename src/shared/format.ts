/** Human-facing formatting for HUD values. Pure functions, tested in tests/format.test.ts. */

export function formatRelativeTime(now: number, ts: number | null): string {
  if (ts === null || ts <= 0 || !Number.isFinite(ts)) return 'never'
  const seconds = Math.max(0, Math.floor((now - ts) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} d ago`
  return new Date(ts).toLocaleDateString()
}

export function formatDistanceKm(km: number): string {
  if (!Number.isFinite(km)) return '—'
  if (km < 1) return `${Math.round(km * 1000)} m`
  if (km < 100) return `${km.toFixed(1)} km`
  return `${Math.round(km)} km`
}

const ROLE_LABELS: Record<string, string> = {
  repeater: 'Repeater',
  room: 'Room server',
  observer: 'Observer',
  companion: 'Companion radio',
  sensor: 'Sensor',
}

export function roleLabel(kind: string): string {
  return ROLE_LABELS[kind] ?? 'Radio node'
}
