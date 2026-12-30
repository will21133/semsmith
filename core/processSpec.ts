// What is asked of a moderation analysis. Kept with the project.
import { z } from 'zod';

const variable = z.object({ name: z.string().min(1).max(200), items: z.array(z.string()).min(1).max(200) });
export const processSchema = z.object({
  x: variable.optional(),
  y: variable.optional(),
  /** Mediators, side by side (parallel) */
  m: z.array(variable).max(6).default([]),
  w: variable.optional(),
  /** Paths that depend on W: a = X → M, b = M → Y, c = X → Y */
  on: z.array(z.enum(['a', 'b', 'c'])).max(3).default(['c']),
  covariates: z.array(variable).max(20).default([]),
  /** Subtract the mean from X, M and W before multiplying. Slopes and tests of the products do not change. */
  center: z.boolean().default(true),
  /** Standard errors that allow for unequal error variances (HC3) */
  robust: z.boolean().default(false),
  boot: z.number().int().min(0).max(20000).default(5000),
});
export type ProcessSpec = z.infer<typeof processSchema>;
export type Variable = z.infer<typeof variable>;
