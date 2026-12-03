// Browser side of the new design loop (agent-dev-62): the model call goes to /api/agent/model, the questions use the chat
// card, the drawing uses the scene. Every step is pushed to the activity list.
import { pushStep } from './design-activity'
import { askUser, NO, YES } from './design-questions'
import { floorsEnabled, runAgentLoop as run, type IntakeLike, type LoopOutcome, type ModelPost } from './design-loop-core'
import { drawRooms, siteInfoFromScene } from './design-loop-scene'
import { loadSkillText } from './design-skills'
import { outlineSite } from './design-outline'
import { runDesign, type SiteInfo } from './design-tools'
import type { GRoom, Pt } from './geometry-check'
import { whyModelFailed } from './model-error-text'

export const post = (signal?: AbortSignal): ModelPost => async (body) => {
  try {
    const res = await fetch('/api/agent/model', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...(signal ? { signal } : {}) })
    const j = (await res.json().catch(() => null)) as { ok?: boolean; text?: string; model?: string; error?: string; fatal?: boolean; attempts?: { reason?: string }[] } | null
    if (j?.ok && typeof j.text === 'string') return { ok: true, text: j.text, model: j.model ?? '' }
    console.warn('[sanad] chat failed:', res.status, j?.error ?? 'no answer')
    return { ok: false, error: j?.error ?? `http_${res.status}`, ...(j?.fatal ? { fatal: true } : {}), ...(j?.attempts ? { attempts: j.attempts } : {}) }
  } catch (e) {
    console.warn('[sanad] model request failed:', e)
    return { ok: false, error: 'network', attempts: [{ reason: 'network' }] }
  }
}

type LoopIn = { answers: IntakeLike; notes?: string; ar: boolean; model?: string; signal?: AbortSignal; stop?: () => boolean }

/** agent-dev-98: the floor names the steps windows carry */
const FLOOR_AR = ['الدور الأرضي', 'الدور الأول', 'الدور الثاني', 'الدور الثالث']
const FLOOR_EN = ['Ground floor', 'First floor', 'Second floor', 'Third floor']
const floorName = (f: number) => ({ ar: FLOOR_AR[f] ?? `الدور ${f}`, en: FLOOR_EN[f] ?? `Floor ${f}` })

async function runOneFloor(o: LoopIn, upper?: { site: SiteInfo; stairs?: GRoom }, upperRooms?: string[], floorIdx = 0): Promise<LoopOutcome> {
  // one steps window per floor (a one-floor design keeps the single window it always had)
  pushStep({ kind: 'floor', ...floorName(floorIdx) })
  const s = siteInfoFromScene()
  if (!s.ok) {
    const text = s.error === 'no_plot' ? (o.ar ? 'ارسم الأرض أولًا ثم ابدأ التصميم.' : 'Draw the plot first, then start the design.') : o.ar ? 'ما قدرتش أحسب مساحة البناء المسموحة للأرض. راجع حدود الأرض.' : 'Could not work out the buildable area of the plot. Check the plot boundary.'
    pushStep({ kind: 'error', text })
    return { ok: false, reason: text, stopped: false, requests: 0, state: null }
  }
  return run({
    answers: o.answers,
    ...(o.notes ? { notes: o.notes } : {}),
    site: s.site,
    ar: o.ar,
    loadSkill: loadSkillText,
    post: post(o.signal),
    ...(o.model ? { model: o.model } : {}),
    draw: drawRooms,
    ...(upper ? { upper } : {}),
    ...(upperRooms?.length ? { upperRooms } : {}),
    onStep: pushStep,
    ...(o.stop ? { stop: o.stop } : {}),
    whyFailed: (a) => whyModelFailed(a, o.ar),
    run: (ctx, model) => runDesign({ ...ctx, ask: askUser }, model),
  })
}

/**
 * Floor by floor (agent-dev-70): design and draw the ground floor, then ask the user before each next floor.
 * NEXT_PUBLIC_PLANIFY_FLOORS=0 designs the ground floor only, as before. Never throws.
 */
export async function runAgentLoop(o: LoopIn): Promise<LoopOutcome> {
  const first = await runOneFloor(o)
  if (!first.ok || !floorsEnabled()) return first
  const floors = first.state.brief?.floors ?? 1
  const s = siteInfoFromScene()
  const ground = first.state.verified
  if (floors < 2 || !s.ok || !ground?.length) return first
  const stairs = ground.find((r) => r.kind === 'stairs')
  let summary = first.summary
  let rooms = first.rooms
  let requests = first.requests
  let last: LoopOutcome = first
  for (let f = 2; f <= floors; f++) {
    if (o.stop?.()) break
    const fname = floorName(f - 1)
    const name = o.ar ? fname.ar : fname.en.charAt(0).toLowerCase() + fname.en.slice(1)
    const answer = await askUser({ type: 'yesno', body: o.ar ? `تم رسم الدور السابق. أنتقل لتصميم ${name}؟` : `The previous floor is drawn. Move on to design ${name}?` })
    if (answer === NO || answer !== YES) break
    // agent-dev-89: the split the model chose (or the default) on the ground run decides the upper floor's rooms
    const next = await runOneFloor(o, { site: outlineSite(ground, s.site.frontEdge, s.site.buildable), ...(stairs ? { stairs } : {}) }, first.state.brief?.upperRooms, f - 1)
    if (!next.ok) {
      // the ground floor stays drawn; the reason is reported on its own
      return { ...first, summary: `${summary}\n\n${o.ar ? `الدور الأول ما اكتملش: ${next.reason}` : `The first floor did not finish: ${next.reason}`}` }
    }
    summary = `${summary}\n\n${next.summary}`
    rooms += next.rooms
    requests += next.requests
    last = next
  }
  return last === first ? first : { ...(last as Extract<LoopOutcome, { ok: true }>), summary, rooms, requests }
}
