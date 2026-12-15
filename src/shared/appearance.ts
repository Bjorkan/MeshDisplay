import {z} from 'zod'

export const themeSchema = z.enum(['day', 'dawn', 'dusk', 'night'])
export const weatherSchema = z.enum(['clear', 'fog', 'cloudy', 'rain', 'snow'])
export const seasonSchema = z.enum(['auto', 'spring', 'summer', 'autumn', 'winter'])
export type Appearance = {
  theme: z.infer<typeof themeSchema>
  weather: z.infer<typeof weatherSchema>
  season: z.infer<typeof seasonSchema>
}
