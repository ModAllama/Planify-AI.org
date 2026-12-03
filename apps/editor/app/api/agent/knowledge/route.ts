import { formatLayout, isSkillName, listSkills, loadKnowledge, searchLayouts } from '@/lib/design-knowledge'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'cache-control': 'no-store' }
const MAX_TEXT = 6000

/**
 * GET /api/agent/knowledge?tool=load_skill&name=NAME
 *     /api/agent/knowledge?tool=find_layouts&bedrooms=4&lotWidth=20&lotDepth=20
 * Read-only. Returns { ok, result } or { ok: false, error }, the same shape the editor's scene tools use.
 */
export function GET(request: Request) {
  const q = new URL(request.url).searchParams
  const tool = q.get('tool')
  if (tool === 'load_skill') {
    const name = (q.get('name') ?? '').trim()
    if (!isSkillName(name) && !listSkills().includes(name)) {
      return Response.json({ ok: false, error: `Unknown note "${name}". Available: ${listSkills().join(', ')}` }, { headers: NO_STORE })
    }
    const { text } = loadKnowledge(name)
    return Response.json({ ok: true, result: text.slice(0, MAX_TEXT) }, { headers: NO_STORE })
  }
  if (tool === 'find_layouts') {
    const n = (k: string) => {
      const v = Number(q.get(k))
      return Number.isFinite(v) && v > 0 ? v : undefined
    }
    const found = searchLayouts({ bedrooms: n('bedrooms'), lotWidth: n('lotWidth'), lotDepth: n('lotDepth') })
    const text = found.map(formatLayout).join('\n\n')
    return Response.json({ ok: true, result: text ? text.slice(0, MAX_TEXT) : 'No example layouts are loaded.' }, { headers: NO_STORE })
  }
  return Response.json({ ok: false, error: 'Unknown tool' }, { status: 400, headers: NO_STORE })
}
