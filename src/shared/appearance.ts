import {z} from 'zod'

export const themeSchema = z.enum(['day', 'night'])
export type Appearance = {theme: z.infer<typeof themeSchema>}
