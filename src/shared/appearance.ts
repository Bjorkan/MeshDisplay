import {z} from 'zod'

export const themeSchema = z.enum(['auto', 'day', 'night'])
export type Appearance = {theme: z.infer<typeof themeSchema>}

/** An explicit IANA zone avoids using the timezone of a remotely located TV.
 * Empty configuration deliberately falls back to the browser's local clock. */
export function validTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en-GB', {timeZone: zone})
    return true
  } catch {
    return false
  }
}

export function localHour(now: number, timeZone?: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timeZone || undefined,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(now))
  const part = (type: string) => Number(parts.find((value) => value.type === type)?.value ?? 0)
  return part('hour') + part('minute') / 60 + part('second') / 3600
}

const smooth = (t: number) => t * t * (3 - 2 * t)

/** Artistic local-time cycle, not an astronomical sunrise calculation.
 * 06–08 dawn, 18–20 dusk, with continuous values across midnight. */
export function daylightAt(theme: Appearance['theme'], hour: number) {
  if (theme === 'day') return 1
  if (theme === 'night') return 0
  if (hour < 6 || hour >= 20) return 0
  if (hour < 8) return smooth((hour - 6) / 2)
  if (hour < 18) return 1
  return 1 - smooth((hour - 18) / 2)
}
