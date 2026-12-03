// Soft limits for a design (agent-dev-64). They only WARN, they never block a drawing, and each one can be changed or
// switched off. Nothing here is a building-code number: the values are the user's own guidance and can be edited.
//   upperCeiling  how much larger the upper floor may be than the ground floor, as a fraction (0.2 = 20 percent), measured
//                 on the footprint INCLUDING overhangs. null switches the check off.
// Set a different value in .env.local: NEXT_PUBLIC_PLANIFY_LIMITS={"upperCeiling":0.25}  (or {"upperCeiling":null}).
import { floorArea, type PlanModel } from './plan-model'

export type Limits = { upperCeiling: number | null }
export const DEFAULT_LIMITS: Limits = { upperCeiling: 0.2 }

export function limitsFromText(text: string | undefined): Limits {
  if (!text) return { ...DEFAULT_LIMITS }
  try {
    const raw = JSON.parse(text) as { upperCeiling?: unknown }
    const c = raw.upperCeiling
    return { upperCeiling: c === null ? null : typeof c === 'number' && Number.isFinite(c) && c >= 0 && c <= 5 ? c : DEFAULT_LIMITS.upperCeiling }
  } catch {
    return { ...DEFAULT_LIMITS }
  }
}
export const limitsFromEnv = (): Limits => limitsFromText(process.env.NEXT_PUBLIC_PLANIFY_LIMITS)

export type LimitWarning = { code: 'upper_ceiling'; level: number; ar: string; en: string; detail: string }

const r1 = (n: number) => Math.round(n * 10) / 10

export function checkLimits(model: PlanModel, limits: Limits = DEFAULT_LIMITS): LimitWarning[] {
  const out: LimitWarning[] = []
  const ground = model.floors.find((f) => f.level === 0)
  if (limits.upperCeiling !== null && ground) {
    const g = floorArea(ground)
    for (const f of model.floors) {
      if (f.level === 0 || g <= 0) continue
      const a = floorArea(f)
      const over = a / g - 1
      if (over > limits.upperCeiling + 1e-9) {
        const pct = Math.round(over * 100)
        const cap = Math.round(limits.upperCeiling * 100)
        out.push({
          code: 'upper_ceiling',
          level: f.level,
          ar: `مساحة الدور ${f.level} (${r1(a)} م²) أكبر من الأرضي (${r1(g)} م²) بنسبة ${pct}% وهذا فوق السقف ${cap}%. السقف إرشاد وليس إلزامًا.`,
          en: `Floor ${f.level} (${r1(a)} m2) is ${pct}% larger than the ground floor (${r1(g)} m2), above the ${cap}% ceiling. The ceiling is guidance, not a rule.`,
          detail: `upper ${a} ground ${g} over ${over}`,
        })
      }
    }
  }
  return out
}
