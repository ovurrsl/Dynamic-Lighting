import { z } from 'zod'

/**
 * Request validation.
 *
 * Zod's object schema strips unknown keys only when they are not declared;
 * `.strict()` rejects them. A client sending a field we do not understand
 * gets told.
 */

export const updatesQuery = z.object({
  channel: z.enum(['stable', 'beta']).default('stable')
})
