// Browser side of the new design loop (agent-dev-62): the model call goes to /api/agent/model, the questions use the chat
// card, the drawing uses the scene. Every step is pushed to the activity list.
import { pushStep } from './design-activity'
import { askUser } from './design-questions'
import { runAgentLoop as run, type IntakeLike, type LoopOutcome, type ModelPost } from './design-loop-core'
import { drawRooms, siteInfoFromScene } from './design-loop-scene'
import { loadSkillText } from './design-skills'
import { runDesign } from './design-tools'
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

export async function runAgentLoop(o: { answers: IntakeLike; notes?: string; ar: boolean; model?: string; signal?: AbortSignal; stop?: () => boolean }): Promise<LoopOutcome> {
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
    onStep: pushStep,
    ...(o.stop ? { stop: o.stop } : {}),
    whyFailed: (a) => whyModelFailed(a, o.ar),
    run: (ctx, model) => runDesign({ ...ctx, ask: askUser }, model),
  })
}
