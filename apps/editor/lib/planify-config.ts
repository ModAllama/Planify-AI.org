// One validated place for the numbers the packing and the harness need (agent-dev-73). zod checks them once at load;
// a wrong value falls back to its default with a console warning. EVERY number here is a DEFAULT, not a building code.
// Older constants (min angle, caps, score weights) stay where they are for now and move here step by step.
import { z } from 'zod'

const PackSchema = z.object({
  /** rough floor area (m2) a room of each size class is given when zones are re-cut to fit the rooms; a number size is used as is */
  areaBySize: z.object({ small: z.number().positive(), medium: z.number().positive(), large: z.number().positive() }),
  /** a zone never gets less than this share of its row, so a tiny room still gets a usable zone */
  minZoneShare: z.number().min(0).max(0.5),
  /** switch: re-cut the zones to fit the rooms so no zone is empty and nothing is left as a hole */
  packZones: z.boolean(),
})

export const ConfigSchema = z.object({ pack: PackSchema })
export type PlanifyConfig = z.infer<typeof ConfigSchema>

export const DEFAULT_CONFIG: PlanifyConfig = {
  pack: { areaBySize: { small: 8, medium: 16, large: 30 }, minZoneShare: 0.08, packZones: true },
}

/** NEXT_PUBLIC_PLANIFY_PACK=0 turns the zone re-cut off; NEXT_PUBLIC_PLANIFY_CONFIG may hold a JSON object that overrides defaults. */
export function loadConfig(env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}): PlanifyConfig {
  let merged: unknown = DEFAULT_CONFIG
  const raw = env.NEXT_PUBLIC_PLANIFY_CONFIG
  if (raw) {
    try {
      const o = JSON.parse(raw) as { pack?: Record<string, unknown> }
      merged = { pack: { ...DEFAULT_CONFIG.pack, ...(o.pack ?? {}), areaBySize: { ...DEFAULT_CONFIG.pack.areaBySize, ...((o.pack?.areaBySize as object) ?? {}) } } }
    } catch {
      console.warn('[planify] NEXT_PUBLIC_PLANIFY_CONFIG is not valid JSON, using defaults')
    }
  }
  const parsed = ConfigSchema.safeParse(merged)
  const cfg = parsed.success ? parsed.data : DEFAULT_CONFIG
  if (!parsed.success) console.warn('[planify] config rejected, using defaults:', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  if (env.NEXT_PUBLIC_PLANIFY_PACK === '0') return { pack: { ...cfg.pack, packZones: false } }
  return cfg
}

export const CONFIG: PlanifyConfig = loadConfig()
