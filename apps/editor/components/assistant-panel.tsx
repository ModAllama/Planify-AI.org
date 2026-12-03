'use client'

import { useLocale, useScene } from '@pascal-app/core'
import { uiFlag } from '@pascal-app/editor'
import { useViewer } from '@pascal-app/viewer'
import { useCallback, useEffect, useRef, useState } from 'react'
import { extractPlan, type Plan, validatePlan } from '@/lib/agent-plan'
import { type ApplyHandle, applyPlan, designFront, plotBuildable, plotFit, previewFit, siteBounds, undoPlan, upperLevelMissing } from '@/lib/apply-plan'
import { loadChatSettings, saveChatSettings } from '@/lib/chat-settings'
import { ChatSettingsView } from './chat-settings-view'
import { SanadIcon } from './sanad-icon'
import { SanadMark } from './sanad-mark'
import { looksLikeLayoutRequest } from '@/lib/design-brief'
import { intakeEnabled, loadIntake } from '@/lib/design-intake'
import { DesignIntakeCard } from './design-intake-card'
import { DesignQuestionCard } from './design-question-card'
import { DesignStartButton } from './design-start-button'
import { ActivityList } from './design-activity-list'
import { isToolOnly, stripToolBlocks } from '@/lib/tool-text'
import { resetActivity } from '@/lib/design-activity'
import { runAgentLoop } from '@/lib/design-loop-client'
import { agentLoopEnabled, cancelAll, startButtonEnabled } from '@/lib/design-questions'
import { whyModelFailed } from '@/lib/model-error-text'
import { answerRun, type LogEntry, type RunState, resumeRun } from '@/lib/design-state'
import { checkDesign, type Violation } from '@/lib/design-rules'
import { extractToolCalls, formatToolResults, runSceneTool, type ToolCall, type ToolResult, TOOL_RESULTS_PREFIX } from '@/lib/scene-tools'
import { addUpload, ATTACH_EVENT, getUpload, isAcceptedFile, isImage, toVisionDataUrl } from '@/lib/uploads-store'
import { describeNode, listMentionable, type Mention, mentionToken, splitMentions } from '@/lib/mentions'

type Msg = {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  modelUsed: string | null
  usedFallback: boolean
}
type Conv = { id: string; title: string }
type Attempt = {
  model: string
  ok: boolean
  status: number | null
  reason: string
  detail?: string
}

const TEXT = {
  en: {
    title: 'Assistant',
    newChat: 'New chat',
    placeholder: 'Ask a question…',
    send: 'Send',
    thinking: 'Thinking…',
    answeredBy: 'Answered by',
    fallback: 'fallback model',
    failed: 'No model answered. Your message is saved. Try again.',
    unavailable: 'The assistant could not load. Check the dev server log.',
    note: 'Answers only. The assistant cannot edit the plan or quote building-code values yet.',
    history: 'Previous chats',
    empty: 'No messages yet.',
    delete: 'Delete this chat',
    you: 'You',
  },
  ar: {
    title: 'المساعد',
    newChat: 'محادثة جديدة',
    placeholder: 'اكتب سؤالك…',
    send: 'إرسال',
    thinking: 'جارٍ التفكير…',
    answeredBy: 'أجاب',
    fallback: 'نموذج احتياطي',
    failed: 'لم يجب أي نموذج. رسالتك محفوظة، حاول مرة أخرى.',
    unavailable: 'تعذر تحميل المساعد. راجع سجل الخادم.',
    note: 'إجابات فقط. المساعد لا يعدّل المخطط ولا يذكر قيم كود البناء بعد.',
    history: 'المحادثات السابقة',
    empty: 'لا توجد رسائل بعد.',
    delete: 'حذف هذه المحادثة',
    you: 'أنت',
  },
} as const

function projectIdFromPath(): string | null {
  const match = window.location.pathname.match(/\/project\/([A-Za-z0-9_-]{1,100})/)
  return match?.[1] ?? null
}

/**
 * Assistant rail panel: plain Q&A with saved history per project.
 * It only talks to /api/agent/chat. It cannot change the scene.
 */
export function AssistantPanel() {
  const locale = useLocale()
  const t = locale.startsWith('ar') ? TEXT.ar : TEXT.en
  const dir = locale.startsWith('ar') ? 'rtl' : 'ltr'
  const [projectId, setProjectId] = useState<string | null>(null)
  const [conv, setConv] = useState<Conv | null>(null)
  const [convs, setConvs] = useState<Conv[]>([])
  const [view, setView] = useState<'chat' | 'settings'>('chat')
  const [chatSettings, setChatSettings] = useState(() => loadChatSettings())
  const [messages, setMessages] = useState<Msg[]>([])
  const [draft, setDraft] = useState('')
  // Fixed questions before a design run (agent-dev-49): asked by code, no model request.
  const [intake, setIntake] = useState<{ newConversation: boolean } | null>(null)
  const intakeGo = useRef(false)
  const intakeFacts = useRef('')
  // Free chat: the user chose to chat without the design questions. Reset for every new chat.
  const [chatOpen, setChatOpen] = useState(false)
  // Text a code-started design sends (the answered questions), kept so Retry and Start over can send it again.
  const forcedText = useRef<string | undefined>(undefined)
  // Images the user attached to the next message: a small copy is sent to the model, nothing is stored on the server.
  const [attached, setAttached] = useState<{ id: string; name: string; dataUrl: string }[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const attachById = useCallback(async (id: string) => {
    try {
      const rec = await getUpload(id)
      if (!rec || !isImage(rec.type)) return
      const dataUrl = await toVisionDataUrl(rec.blob)
      setAttached((cur) => (cur.some((a) => a.id === id) ? cur : [...cur, { id, name: rec.name, dataUrl }].slice(0, 3)))
    } catch (cause) {
      console.warn('[sanad] could not attach the image:', cause)
    }
  }, [])
  useEffect(() => {
    const onAttach = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id
      if (id) void attachById(id)
    }
    window.addEventListener(ATTACH_EVENT, onAttach)
    return () => window.removeEventListener(ATTACH_EVENT, onAttach)
  }, [attachById])
  const [mentions, setMentions] = useState<Mention[]>([])
  const [picker, setPicker] = useState<string | null>(null)
  // The model picker: '' means the server's configured model. The choice is kept in this browser
  // and sent as body.model; the server swaps only the model id. The free shortlist comes from
  // /api/agent/status, so it always matches the active provider.
  const [modelChoice, setModelChoice] = useState('')
  const [modelList, setModelList] = useState<string[]>([])
  const [serverModel, setServerModel] = useState<string | null>(null)
  useEffect(() => {
    try {
      setModelChoice(window.localStorage.getItem('planify-llm-model') ?? '')
    } catch {}
    fetch('/api/agent/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { chat?: { model?: string | null }; models?: string[] } | null) => {
        if (!data) return
        setModelList(Array.isArray(data.models) ? data.models : [])
        setServerModel(data.chat?.model ?? null)
      })
      .catch(() => {})
  }, [])
  const pickModel = (value: string) => {
    setModelChoice(value)
    try {
      if (value) window.localStorage.setItem('planify-llm-model', value)
      else window.localStorage.removeItem('planify-llm-model')
    } catch {}
  }
  // Selecting elements in the editor mentions them: the chat then knows their exact ids.
  const selectedIds = useViewer((s) => s.selection.selectedIds)
  useEffect(() => {
    const next = selectedIds.map((id) => describeNode(id)).filter((m): m is Mention => m !== null)
    if (next.length > 0) setMentions(next.slice(0, 8))
  }, [selectedIds])
  const addMention = (m: Mention) => setMentions((cur) => (cur.some((c) => c.id === m.id) ? cur : [...cur, m].slice(0, 8)))
  const [busy, setBusy] = useState(false)
  const [waited, setWaited] = useState(0)
  const [run, setRun] = useState<{ log: LogEntry[]; note: string | null } | null>(null)
  const stopRef = useRef(false)
  const [loopRunning, setLoopRunning] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const lastFail = useRef<{ note: string; log: LogEntry[]; canResume: boolean } | null>(null)
  const [designFail, setDesignFail] = useState<{ note: string; log: LogEntry[]; newConversation: boolean; canResume: boolean } | null>(null)
  const saveKey = (pid: string) => `pascal-design-run:${pid}`
  const readSaved = (pid: string): { state: RunState; message: string; userText: string; newConversation: boolean } | null => {
    try {
      const raw = window.localStorage.getItem(saveKey(pid))
      if (!raw) return null
      const v = JSON.parse(raw)
      return v?.state && Array.isArray(v.state.log) && typeof v.message === 'string' ? v : null
    } catch {
      return null
    }
  }
  const writeSaved = (pid: string, v: unknown) => {
    try {
      window.localStorage.setItem(saveKey(pid), JSON.stringify(v))
    } catch {}
  }
  const clearSaved = (pid: string) => {
    try {
      window.localStorage.removeItem(saveKey(pid))
    } catch {}
  }
  const [error, setError] = useState<string | null>(null)
  const [attempts, setAttempts] = useState<Attempt[]>([])
  // The full technical detail goes to the console for debugging. The chat only shows a friendly message.
  useEffect(() => {
    if (attempts.length > 0) console.warn('[sanad] model attempts failed:', attempts)
  }, [attempts])
  useEffect(() => {
    if (designFail) console.warn('[sanad] design run failed:', designFail.note, designFail.log)
  }, [designFail])
  const endRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async (pid: string, conversationId?: string) => {
    try {
      const qs = new URLSearchParams({ projectId: pid })
      if (conversationId) qs.set('conversationId', conversationId)
      const res = await fetch(`/api/agent/chat?${qs}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      const data = (await res.json()) as {
        conversation: Conv | null
        conversations: Conv[]
        messages: Msg[]
      }
      setConv(data.conversation)
      setConvs(data.conversations)
      setMessages(data.messages)
      setError(null)
    } catch {
      setError('unavailable')
    }
  }, [])

  useEffect(() => {
    const pid = projectIdFromPath()
    setProjectId(pid)
    if (pid) void load(pid)
    // A design that stopped or failed earlier is kept in this browser: offer to continue it.
    const saved = pid ? readSaved(pid) : null
    if (saved && saved.state.status !== 'done' && saved.state.status !== 'asked') {
      setDesignFail({
        note: `An unfinished design is saved (${saved.state.log.length} steps, ${Object.keys(saved.state.placed).length} rooms placed). Press Continue to carry on from there.`,
        log: saved.state.log,
        newConversation: saved.newConversation,
        canResume: true,
      })
    }
  }, [load])

  useEffect(() => {
    if (!busy) {
      setWaited(0)
      return
    }
    const id = setInterval(() => setWaited((s) => s + 1), 1000)
    return () => clearInterval(id)
  }, [busy])

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when messages or busy change
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, busy])

  /** The agent loop: one short call per step. Returns saved, stopped, or failed (then the plain chat call runs). */
  const runDesign = async (
    message: string,
    userText: string,
    newConversation: boolean,
    resume?: RunState,
  ): Promise<'saved' | 'stopped' | 'failed'> => {
    stopRef.current = false
    const post = async (body: Record<string, unknown>) => {
      const ctl = new AbortController()
      abortRef.current = ctl
      const res = await fetch('/api/agent/design', {
        signal: ctl.signal,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          projectId,
          ...body,
          ...(modelChoice ? { model: modelChoice } : {}),
          ...(conv && !newConversation ? { conversationId: conv.id } : {}),
          ...(newConversation ? { newConversation: true } : {}),
        }),
      })
      if (!res.ok) throw new Error(String(res.status))
      return (await res.json()) as { state: RunState; conversationId?: string }
    }
    // Sleeps in short slices so Stop takes effect at once.
    const sleep = async (ms: number) => {
      for (let left = ms; left > 0 && !stopRef.current; left -= 200) await new Promise((resolve) => setTimeout(resolve, Math.min(200, left)))
    }
    let state: RunState | null = null
    const keep = () => {
      if (state && projectId) writeSaved(projectId, { state, message, userText, newConversation })
    }
    try {
      if (resume) {
        // Continue: same state and step log, nothing reset. The server keeps nothing, so the saved state is the memory.
        state = resume.status === 'running' ? resume : resumeRun(resume)
      } else {
        // The design works on the plot: the largest box inside the site polygon after the setbacks (plus the 1.5 m design margin).
        const pb = plotBuildable()
        const lot = siteBounds()
        const lotSize = pb?.result.ok
          ? { width: (plotFit() ?? pb.result.box).width + 3, depth: (plotFit() ?? pb.result.box).depth + 3 }
          : lot
            ? { width: lot.maxX - lot.minX, depth: lot.maxZ - lot.minZ }
            : null
        state = (
          await post({
            op: 'start',
            message,
            locale,
            ...(lotSize ? { lot: lotSize } : {}),
            ...(designFront() ? { front: designFront() } : {}),
          })
        ).state
      }
      keep()
      setRun({ log: state.log, note: null })
      let savedId: string | undefined
      while (state.status === 'running') {
        if (stopRef.current) {
          lastFail.current = { note: locale.startsWith('ar') ? '\u062a\u0645 \u0627\u0644\u0625\u064a\u0642\u0627\u0641. \u0627\u0644\u062a\u0642\u062f\u0645 \u0645\u062d\u0641\u0648\u0638.' : 'Stopped. Your progress is saved.', log: state.log, canResume: true }
          return 'stopped'
        }
        const data = await post({ op: 'step', state, userText })
        state = data.state
        savedId = data.conversationId ?? savedId
        keep()
        setRun({ log: state.log, note: null })
        // Be gentle with free models: a short pause between steps, a longer one after "no model answered".
        const lastEntry = state.log[state.log.length - 1]
        if (lastEntry && !lastEntry.ok) console.warn('[sanad] step rejected:', lastEntry.action, lastEntry.result)
        if (state.status === 'running') {
          await sleep(lastEntry && !lastEntry.ok && lastEntry.result.startsWith('No model answered') ? Math.min(15_000, 3000 * Math.max(1, state.stuck)) : 400)
        }
      }
      if (state.status === 'done' || state.status === 'asked') {
        // A finished run is cleared. A run waiting for the user's answer stays saved: the answer resumes it.
        if (projectId) {
          if (state.status === 'done') clearSaved(projectId)
          else keep()
        }
        setRun(null)
        await load(projectId as string, savedId ?? conv?.id)
        return 'saved'
      }
      lastFail.current = { note: state.failure ?? 'The design agent stopped', log: state.log, canResume: true }
      return 'failed'
    } catch (cause) {
      if (stopRef.current) {
        // Stop aborted the request in flight. The last finished step is saved, so Continue picks up from it.
        lastFail.current = { note: locale.startsWith('ar') ? '\u062a\u0645 \u0627\u0644\u0625\u064a\u0642\u0627\u0641. \u0627\u0644\u062a\u0642\u062f\u0645 \u0645\u062d\u0641\u0648\u0638.' : 'Stopped. Your progress is saved.', log: (state as RunState | null)?.log ?? [], canResume: state !== null }
        return 'stopped'
      }
      console.warn('[sanad] design request failed:', cause)
      const code = cause instanceof Error ? cause.message : ''
      lastFail.current = {
        note: `The design agent is not available (${code || 'network error'}). Check that the dev server is running and the model settings in .env are right.${state ? ' Your progress is saved: press Continue.' : ''}`,
        log: (state as RunState | null)?.log ?? [],
        canResume: state !== null,
      }
      return 'failed'
    }
  }

  /** Scene tools run here in the browser; read-only knowledge tools run on the server. */
  const runTool = async (call: ToolCall): Promise<ToolResult> => {
    if (call.tool === 'load_skill' || call.tool === 'find_layouts') {
      try {
        const qs = new URLSearchParams({ tool: call.tool })
        for (const [k, v] of Object.entries(call.args ?? {})) if (typeof v === 'string' || typeof v === 'number') qs.set(k, String(v))
        const r = await fetch(`/api/agent/knowledge?${qs}`, { cache: 'no-store' })
        return (await r.json()) as ToolResult
      } catch {
        return { ok: false, error: 'The knowledge service is not available.' }
      }
    }
    return runSceneTool(call)
  }

  const send = async (newConversation = false, forced?: string) => {
    forcedText.current = forced
    const typed = (forced ?? draft).trim()
    if (!projectId || !typed || busy) return
    const base = mentions.length > 0 ? `${typed}\n${mentions.map(mentionToken).join(' ')}` : typed
    const text = attached.length > 0 ? `${base}\n${attached.map((a) => `[image: ${a.name}]`).join(' ')}` : base
    setBusy(true)
    setError(null)
    setAttempts([])
    setDesignFail(null)
    try {
      // Layout requests go to the design agent: many short steps, the model decides each one.
      // If the user is answering the agent's questions, the original request is sent along with the answer.
      const last = messages[messages.length - 1]
      const answering = last?.role === 'assistant' && last.modelUsed === 'design agent (questions)'
      const firstAsk = answering ? [...messages].reverse().find((m) => m.role === 'user')?.content : undefined
      // With no rooms yet, a request for a house goes straight to the design agent. Otherwise the chat
      // decides: it can edit with tools, or call design_house.
      const emptyPlan = !Object.values(useScene.getState().nodes as Record<string, { type: string }>).some((n) => n.type === 'zone')
      const isLayout = forced !== undefined || (emptyPlan && mentions.length === 0 && attached.length === 0 && looksLikeLayoutRequest(text))
      if (isLayout && !answering && intakeEnabled() && chatSettings.intake && !intakeGo.current) {
        setIntake({ newConversation })
        return
      }
      const facts = intakeFacts.current
      intakeGo.current = false
      intakeFacts.current = ''
      if (agentLoopEnabled() && isLayout && !answering) {
        // The new design loop (agent-dev-62): the questions were answered by code, the model gets one request per step.
        const ctl = new AbortController()
        abortRef.current = ctl
        stopRef.current = false
        resetActivity()
        setLoopRunning(true)
        const stamp = Date.now()
        setMessages((m) => [...m, { id: `loop-u-${stamp}`, role: 'user', content: typed, modelUsed: null, usedFallback: false }])
        const out = await runAgentLoop({ answers: loadIntake(), notes: forced === undefined ? typed : '', ar: locale.startsWith('ar'), ...(modelChoice ? { model: modelChoice } : {}), signal: ctl.signal, stop: () => stopRef.current })
        setLoopRunning(false)
        if (out.ok) {
          setMessages((m) => [...m, { id: `loop-a-${stamp}`, role: 'assistant', content: out.summary, modelUsed: null, usedFallback: false }])
          setDraft('')
        } else if (!out.stopped) {
          console.warn('[sanad] design loop failed:', out.reason)
          setDesignFail({ note: out.reason, log: [], canResume: false, newConversation })
        }
        return
      }
      if (isLayout || answering) {
        // The user is answering the agent's questions: resume the saved run (same state and steps, the
        // answer joins the prompt). Without a saved run (other browser) fall back to the old way.
        const savedRun = answering && projectId ? readSaved(projectId) : null
        const answerState = savedRun && savedRun.state.status === 'asked' ? answerRun(savedRun.state, text) : undefined
        const outcome = answerState
          ? await runDesign(savedRun?.message ?? text, text, false, answerState)
          : await runDesign(`${answering && firstAsk ? `${firstAsk}\n${text}` : text}${facts ? `\n${facts}` : ''}`, text, newConversation)
        if (outcome === 'saved') {
          setDraft('')
          return
        }
        // A stopped or failed design run is shown with its reason, a Continue button (resumes from the
        // saved state) and a Start over button. It never falls back to the plain chat: that path
        // answered with a model's raw reasoning instead of a plan.
        setDesignFail({ ...(lastFail.current ?? { note: 'The design agent stopped', log: [], canResume: false }), newConversation })
        return
      }
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          projectId,
          message: text,
          ...(modelChoice ? { model: modelChoice } : {}),
          ...(conv && !newConversation ? { conversationId: conv.id } : {}),
          ...(newConversation ? { newConversation: true } : {}),
          ...(attached.length > 0 ? { images: attached.map((a) => a.dataUrl) } : {}),
        }),
      })
      const data = (await res.json()) as {
        conversationId?: string
        attempts?: Attempt[]
        assistantMessage?: { content: string }
      }
      if (!res.ok) setAttempts(data.attempts ?? [])
      else {
        setDraft('')
        setAttached([])
      }
      if (!res.ok) setError('failed')
      let convId = data.conversationId ?? conv?.id
      // Tool rounds: the assistant asks for tools, the editor runs them, the results go back as a message.
      let reply = res.ok ? data.assistantMessage?.content : undefined
      for (let round = 0; reply && round < 5; round++) {
        const found = extractToolCalls(reply)
        if (!found) break
        const items: Array<{ call: ToolCall; result: ToolResult }> = []
        let designed = false
        for (const call of found.calls) {
          if (call.tool === 'design_house') {
            const brief = typeof call.args?.brief === 'string' ? call.args.brief : text
            const outcome = await runDesign(brief, brief, false)
            designed = true
            items.push({ call, result: outcome === 'saved' ? { ok: true, result: 'The design agent placed the plan.' } : { ok: false, error: 'The design agent did not finish.' } })
            break
          }
          const result = await runTool(call)
          items.push({ call, result })
          if (!result.ok) break
        }
        if (designed) break
        const follow = await fetch('/api/agent/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId, message: formatToolResults(items), ...(modelChoice ? { model: modelChoice } : {}), ...(convId ? { conversationId: convId } : {}) }),
        })
        if (!follow.ok) {
          setError('failed')
          break
        }
        const next = (await follow.json()) as { conversationId?: string; assistantMessage?: { content: string } }
        convId = next.conversationId ?? convId
        reply = next.assistantMessage?.content
      }
      await load(projectId, convId)
      // load() clears the error; show the failure again so it is never silent
      if (!res.ok) setError('failed')
    } catch {
      setError('unavailable')
    } finally {
      setBusy(false)
      setRun(null)
    }
  }

  /** Resume the saved design run from where it stopped. No reset, same step log. */
  const continueDesign = async () => {
    if (!projectId || busy) return
    const saved = readSaved(projectId)
    if (!saved) {
      setDesignFail(null)
      return
    }
    setBusy(true)
    setError(null)
    setDesignFail(null)
    try {
      const outcome = await runDesign(saved.message, saved.userText, saved.newConversation, saved.state)
      if (outcome === 'saved') {
        setDraft('')
        return
      }
      setDesignFail({ ...(lastFail.current ?? { note: 'The design agent stopped', log: saved.state.log, canResume: true }), newConversation: saved.newConversation })
    } finally {
      setBusy(false)
      setRun(null)
    }
  }

  const removeConv = async (id: string) => {
    if (!projectId) return
    await fetch(`/api/agent/chat?projectId=${projectId}&conversationId=${id}`, { method: 'DELETE' })
    await load(projectId, conv?.id === id ? undefined : conv?.id)
  }

  const startNew = () => {
    resetActivity()
    setChatOpen(false)
    setIntake(null)
    setConv(null)
    setMessages([])
    setError(null)
    setAttempts([])
  }

  const remove = async () => {
    if (!projectId || !conv) return
    await fetch(`/api/agent/chat?projectId=${projectId}&conversationId=${conv.id}`, {
      method: 'DELETE',
    })
    await load(projectId)
  }

  const ar = locale.startsWith('ar')
  const A = ar
    ? {
        title: '\u0633\u0646\u062f',
        sub: '\u0645\u0647\u0646\u062f\u0633\u0643 \u0627\u0644\u0645\u0639\u0645\u0627\u0631\u064a',
        ready: '\u0633\u0646\u062f \u062c\u0627\u0647\u0632',
        readySub: '\u0627\u0634\u0631\u062d \u0644\u064a \u0627\u0644\u0628\u064a\u062a \u0627\u0644\u0644\u064a \u062a\u0628\u064a\u0647\u060c \u0623\u0648 \u0627\u0633\u0623\u0644\u0646\u064a \u0639\u0646 \u0627\u0644\u062a\u0635\u0645\u064a\u0645.',
        hint: '\u0627\u0633\u0623\u0644 \u0633\u0646\u062f \u0623\u0648 \u0635\u0641 \u062a\u0639\u062f\u064a\u0644\u064b\u0627\u2026',
        free: '\u0646\u0645\u0648\u0630\u062c \u0645\u062c\u0627\u0646\u064a',
        s1: '\u0635\u0645\u0645 \u0644\u064a \u0641\u064a\u0644\u0627 \u0633\u0639\u0648\u062f\u064a\u0629',
        s2: '\u0643\u0645 \u0645\u0633\u0627\u062d\u0629 \u0627\u0644\u0645\u062c\u0644\u0633 \u0627\u0644\u0645\u0646\u0627\u0633\u0628\u0629\u061f',
      }
    : {
        title: 'Sanad',
        sub: 'Your architect',
        ready: 'Sanad is ready',
        readySub: 'Describe the house you want, or ask me about the design.',
        hint: 'Ask Sanad or describe a change\u2026',
        free: 'Free model',
        s1: 'Design a Saudi villa',
        s2: 'What size should the majlis be?',
      }
  const lastModel = [...messages].reverse().find((m) => m.role === 'assistant' && m.modelUsed)?.modelUsed ?? null
  const iconBtn =
    'flex h-7 w-7 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-accent hover:text-foreground'
  return (
    <div className="@container flex h-full max-h-dvh min-h-0 flex-col gap-3 overflow-hidden p-3 text-sm" dir={dir}>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-foreground">
          <SanadIcon size={18} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <SanadMark ar={ar} />
          <span className="text-muted-foreground text-xs @max-[22rem]:hidden">{A.sub}</span>
        </span>
        <button
          aria-label={ar ? '\u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0633\u0646\u062f' : 'Sanad settings'}
          aria-pressed={view === 'settings'}
          className={`${iconBtn} ${view === 'settings' ? 'bg-accent text-foreground' : ''}`}
          onClick={() => setView((v) => (v === 'settings' ? 'chat' : 'settings'))}
          title={ar ? '\u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0633\u0646\u062f' : 'Sanad settings'}
          type="button"
        >
          <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="14">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
        {conv ? (
          <button aria-label={t.delete} className={iconBtn} onClick={remove} title={t.delete} type="button">
            <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="14">
              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
            </svg>
          </button>
        ) : null}
        <button aria-label={t.newChat} className={iconBtn} onClick={startNew} title={t.newChat} type="button">
          <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24" width="14">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>
      {view === 'settings' ? (
        <ChatSettingsView
          ar={ar}
          convs={convs}
          currentId={conv?.id ?? null}
          modelChoice={modelChoice}
          modelList={modelList}
          onClose={() => setView('chat')}
          onDeleteConv={(id) => void removeConv(id)}
          onNew={() => {
            startNew()
            setView('chat')
          }}
          onOpenConv={(id) => {
            if (projectId) void load(projectId, id)
            setView('chat')
          }}
          onPickModel={pickModel}
          onSettings={(next) => {
            setChatSettings(next)
            saveChatSettings(next)
          }}
          serverModel={serverModel}
          settings={chatSettings}
        />
      ) : (
        <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {messages.length === 0 && !busy && !intake && startButtonEnabled() && !chatOpen ? (
          <DesignStartButton
            ar={ar}
            onChat={() => setChatOpen(true)}
            onStart={() => {
              // The questions come first, asked by code. Nothing is sent to the model until they are answered.
              setIntake({ newConversation: true })
            }}
          />
        ) : messages.length === 0 && !busy && !startButtonEnabled() ? (
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="flex items-center gap-2 font-medium">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {A.ready}
            </div>
            <p className="mt-1 text-muted-foreground text-xs">{A.readySub}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[A.s1, A.s2].map((s) => (
                <button
                  className="rounded-full border border-border px-2.5 py-1 text-xs hover:bg-accent"
                  key={s}
                  onClick={() => setDraft(s)}
                  type="button"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {messages.filter((m) => !isToolOnly(m.role, m.content)).map((m) => (
          <div className={m.role === 'user' ? 'flex justify-end' : ''} key={m.id}>
            <div
              className={
                m.role === 'user'
                  ? 'max-w-[85%] rounded-2xl bg-primary/15 px-3 py-2'
                  : 'w-full'
              }
            >
              <div className="whitespace-pre-wrap break-words leading-relaxed" dir="auto">
                <MessageText text={m.role === 'assistant' ? stripToolBlocks(extractPlan(m.content)?.textWithoutPlan ?? m.content) : (extractPlan(m.content)?.textWithoutPlan ?? m.content)} />
                <PlanPreview ar={ar} content={m.content} onAsk={setDraft} />
              </div>
              {m.role === 'assistant' && m.modelUsed ? (
                <div className="mt-1 text-muted-foreground text-xs" dir="ltr">
                  {m.modelUsed}
                  {m.usedFallback ? ` (${t.fallback})` : ''}
                </div>
              ) : null}
            </div>
          </div>
        ))}
        {busy && run ? (
          <div className="rounded-xl border border-border bg-card p-2.5 text-xs" dir="ltr">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-medium">
                {ar ? '\u0627\u0644\u062e\u0637\u0648\u0629' : 'Step'} {run.log.length + 1} {'\u00b7'} {waited}s
              </span>
              <button className="rounded-lg border border-border px-2 py-0.5 hover:bg-accent" onClick={() => { stopRef.current = true; abortRef.current?.abort() }} type="button">
                {ar ? '\u0625\u064a\u0642\u0627\u0641' : 'Stop'}
              </button>
            </div>
            <p className="text-muted-foreground" dir="rtl" lang="ar">
              {'\u062c\u0627\u0631\u064a \u0627\u0644\u062a\u0635\u0645\u064a\u0645\u060c \u0633\u0646\u062f \u064a\u0631\u062a\u0628 \u0627\u0644\u063a\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0645\u062e\u0637\u0637...'}
            </p>
          </div>
        ) : busy ? (
          <p className="text-muted-foreground">
            {t.thinking} {waited}s
          </p>
        ) : null}
        {!busy && designFail ? (
          <div className="rounded-xl border border-amber-500/50 bg-card p-2.5 text-xs" dir="ltr">
            <div className="mb-1 font-medium text-amber-400">
              {ar ? '\u0644\u0645 \u064a\u0643\u062a\u0645\u0644 \u0627\u0644\u062a\u0635\u0645\u064a\u0645. \u0633\u0646\u062f \u063a\u064a\u0631 \u0645\u062a\u0627\u062d \u062d\u0627\u0644\u064a\u064b\u0627\u060c \u062d\u0627\u0648\u0644 \u0628\u0639\u062f \u0642\u0644\u064a\u0644.' : 'The design did not finish. Sanad is unavailable right now, try again in a moment.'}
            </div>
            {designFail.canResume ? (
              <button
                className="mt-2 me-2 rounded-lg bg-primary px-2.5 py-1 text-primary-foreground"
                onClick={() => void continueDesign()}
                type="button"
              >
                {ar ? '\u0645\u062a\u0627\u0628\u0639\u0629 \u0645\u0646 \u062d\u064a\u062b \u062a\u0648\u0642\u0641' : 'Continue'}
              </button>
            ) : null}
            <button
              className="mt-2 rounded-lg border border-border px-2.5 py-1 hover:bg-accent"
              onClick={() => {
                if (projectId) clearSaved(projectId)
                void send(designFail.newConversation, forcedText.current)
              }}
              type="button"
            >
              {ar ? '\u0627\u0628\u062f\u0623 \u0645\u0646 \u0627\u0644\u0628\u062f\u0627\u064a\u0629' : 'Start over'}
            </button>
          </div>
        ) : null}
        {intake && !busy ? (
          <DesignIntakeCard
            ar={ar}
            onSkip={() => {
              const nc = intake.newConversation
              setIntake(null)
              // With a typed message, skipping means "design it now". With nothing typed it just closes the questions.
              if (draft.trim()) {
                intakeGo.current = true
                intakeFacts.current = ''
                void send(nc)
              }
            }}
            onStart={(facts) => {
              const nc = intake.newConversation
              setIntake(null)
              intakeGo.current = true
              if (draft.trim()) {
                intakeFacts.current = facts
                void send(nc)
              } else {
                intakeFacts.current = ''
                void send(nc, facts)
              }
            }}
          />
        ) : null}
        <ActivityList ar={ar} running={loopRunning} onStop={() => { stopRef.current = true; abortRef.current?.abort(); cancelAll() }} />
        <DesignQuestionCard />
        <div ref={endRef} />
      </div>
      {error ? (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border bg-card p-2.5 text-xs">
          <div className="min-w-0">
            <div className="font-medium" dir="rtl" lang="ar">
              {'\u0633\u0646\u062f \u063a\u064a\u0631 \u0645\u062a\u0627\u062d \u062d\u0627\u0644\u064a\u064b\u0627\u060c \u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649 \u0628\u0639\u062f \u0642\u0644\u064a\u0644.'}
            </div>
            <div className="text-muted-foreground" dir="ltr" lang="en">
              Sanad is unavailable right now. Please try again in a moment.
            </div>
            {whyModelFailed(attempts, ar) ? <div className="mt-1 text-muted-foreground">{whyModelFailed(attempts, ar)}</div> : null}
          </div>
          {error === 'failed' && (draft.trim() || forcedText.current) ? (
            <button
              className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-primary-foreground"
              onClick={() => void send(false, forcedText.current)}
              type="button"
            >
              {ar ? '\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629' : 'Retry'}
            </button>
          ) : null}
        </div>
      ) : null}
      <form
        className="shrink-0 rounded-2xl border border-border bg-card p-2 focus-within:border-primary"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {mentions.length > 0 ? (
          <div className="mb-1 flex flex-wrap gap-1.5">
            {mentions.map((m) => (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-primary text-xs"
                key={m.id}
                title={m.id}
              >
                @{m.label}
                <button
                  aria-label="Remove"
                  className="opacity-70 hover:opacity-100"
                  onClick={() => setMentions((cur) => cur.filter((c) => c.id !== m.id))}
                  type="button"
                >
                  {'\u00d7'}
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {attached.length > 0 ? (
          <div className="mb-1 flex flex-wrap gap-1.5">
            {attached.map((a) => (
              <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-primary text-xs" key={a.id}>
                <span className="truncate" dir="auto">{a.name}</span>
                <button aria-label={ar ? 'إزالة' : 'Remove'} onClick={() => setAttached((cur) => cur.filter((c) => c.id !== a.id))} type="button">
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {picker !== null ? (
          <div className="mb-1 rounded-xl border border-border bg-background p-1.5">
            <input
              autoFocus
              className="mb-1 w-full rounded-lg bg-transparent px-1.5 py-1 text-xs outline-none"
              dir="auto"
              onChange={(e) => setPicker(e.target.value)}
              placeholder={ar ? '\u0627\u0628\u062d\u062b \u0639\u0646 \u0639\u0646\u0635\u0631\u2026' : 'Find an element\u2026'}
              value={picker}
            />
            <ul className="max-h-[20dvh] overflow-y-auto">
              {listMentionable(picker).map((m) => (
                <li key={m.id}>
                  <button
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-start text-xs hover:bg-accent"
                    onClick={() => {
                      addMention(m)
                      setPicker(null)
                    }}
                    type="button"
                  >
                    <span className="truncate">{m.label}</span>
                    <span className="shrink-0 text-muted-foreground" dir="ltr">
                      {m.type}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <textarea
          className="max-h-[22dvh] min-h-[2.5rem] w-full resize-none bg-transparent px-1 py-1 outline-none"
          dir="auto"
          disabled={busy || !projectId}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
          placeholder={A.hint}
          rows={2}
          value={draft}
        />
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              aria-label={ar ? '\u0625\u0634\u0627\u0631\u0629 \u0625\u0644\u0649 \u0639\u0646\u0635\u0631' : 'Mention an element'}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-border text-muted-foreground text-xs hover:bg-accent"
              onClick={() => setPicker((p) => (p === null ? '' : null))}
              title={ar ? '\u0625\u0634\u0627\u0631\u0629 \u0625\u0644\u0649 \u0639\u0646\u0635\u0631' : 'Mention an element'}
              type="button"
            >
              @
            </button>
            {uiFlag('uploads') && projectId && chatSettings.attachments ? (
              <>
                <button
                  aria-label={ar ? 'إرفاق صورة' : 'Attach an image'}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-border text-muted-foreground text-xs hover:bg-accent"
                  onClick={() => fileInput.current?.click()}
                  title={ar ? 'إرفاق صورة' : 'Attach an image'}
                  type="button"
                >
                  <svg aria-hidden="true" fill="none" height="14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="14">
                    <path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.8-8.8a3.3 3.3 0 0 1 4.7 4.7l-8.9 8.8a1.7 1.7 0 0 1-2.4-2.4l8.2-8.2" />
                  </svg>
                </button>
                <input
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file || !isAcceptedFile(file) || !isImage(file.type)) return
                    try {
                      const rec = await addUpload(projectId, file)
                      await attachById(rec.id)
                    } catch (cause) {
                      console.warn('[sanad] upload failed:', cause)
                    }
                  }}
                  ref={fileInput}
                  type="file"
                />
              </>
            ) : null}
            <span className="truncate rounded-full border border-border px-2.5 py-0.5 text-muted-foreground text-xs" dir="ltr">
              {lastModel ?? A.free}
            </span>
          </span>
          <button
            aria-label={t.send}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
            disabled={busy || !projectId || !draft.trim()}
            type="submit"
          >
            <svg aria-hidden="true" className="rtl:-scale-x-100" fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 24 24" width="16">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </form>
        </>
      )}
    </div>
  )
}

/** Message text with @[label](id) mentions drawn as chips. */
function MessageText({ text }: { text: string }) {
  if (text.startsWith(TOOL_RESULTS_PREFIX)) {
    return (
      <div className="space-y-0.5 font-mono text-muted-foreground text-xs" dir="ltr">
        {text
          .slice(TOOL_RESULTS_PREFIX.length)
          .trim()
          .split('\n')
          .map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static lines
            <div className="truncate" key={i} title={line}>
              <span className={line.startsWith('ok') ? 'text-emerald-400' : 'text-amber-400'}>
                {line.startsWith('ok') ? '\u2713' : '!'}
              </span>{' '}
              {line.replace(/^(ok|ERROR) /, '')}
            </div>
          ))}
      </div>
    )
  }
  const asked = extractToolCalls(text)
  if (asked) {
    return (
      <>
        {asked.text ? <MessageText text={asked.text} /> : null}
        <div className="mt-1 space-y-0.5 font-mono text-muted-foreground text-xs" dir="ltr">
          {asked.calls.map((c, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static list
            <div className="truncate" key={i} title={JSON.stringify(c.args ?? {})}>
              {'\u25b8'} {c.tool} {JSON.stringify(c.args ?? {})}
            </div>
          ))}
        </div>
      </>
    )
  }
  return (
    <>
      {splitMentions(text).map((p, i) =>
        'mention' in p ? (
          <span
            className="mx-0.5 inline-block rounded-full bg-primary/15 px-2 py-0.5 text-primary text-xs"
            // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
            key={i}
            title={p.mention.id}
          >
            @{p.mention.label}
          </span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

/** Step 7B3: shows a proposed plan as a preview. It never changes the scene. */
function PlanPreview({
  content,
  ar,
  onAsk,
}: {
  content: string
  ar: boolean
  onAsk: (text: string) => void
}) {
  const found = extractPlan(content)
  if (!found) return null
  const result = validatePlan(found.raw)
  const L = ar
    ? {
        head: '\u0645\u062e\u0637\u0637 \u0645\u0642\u062a\u0631\u062d (\u0645\u0639\u0627\u064a\u0646\u0629 \u0641\u0642\u0637\u060c \u0644\u0645 \u064a\u062a\u063a\u064a\u0631 \u0634\u064a\u0621)',
        bad: '\u0627\u0644\u0645\u062e\u0637\u0637 \u063a\u064a\u0631 \u0635\u0627\u0644\u062d',
      }
    : { head: 'Proposed plan (preview only, nothing changed)', bad: 'Plan is not valid' }
  return (
    <div className="mt-2 rounded-xl border border-border bg-card p-2.5 text-xs" dir="auto">
      <div className="font-medium">
        {result.ok ? `${L.head} \u00b7 ${result.plan.rooms.length}` : L.bad}
      </div>
      {result.ok ? (
        <>
        <ul className="mt-1 space-y-0.5">
          {result.plan.rooms.map((r, i) => (
            <li key={r.name}>
              {r.name}: {result.areas[i]} m2
            </li>
          ))}
        </ul>
        <PlanActions ar={ar} onAsk={onAsk} plan={result.plan} />
        </>
      ) : (
        <ul className="mt-1 space-y-0.5 text-red-400">
          {result.problems.slice(0, 6).map((p) => (
            <li key={`${p.room}-${p.code}`}>
              {p.room ? `${p.room}: ` : ''}
              {p.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const RULE_AR: Record<Violation['code'], (rooms: string) => string> = {
  no_hall: () => '\u0644\u0627 \u064a\u0648\u062c\u062f \u0645\u0645\u0631 \u064a\u0631\u0628\u0637 \u0627\u0644\u063a\u0631\u0641',
  hall_miss: (r) => `\u063a\u0631\u0641 \u063a\u064a\u0631 \u0645\u062a\u0635\u0644\u0629 \u0628\u0627\u0644\u0645\u0645\u0631: ${r}`,
  detached: (r) => `\u063a\u0631\u0641 \u0645\u0646\u0641\u0635\u0644\u0629 \u0639\u0646 \u0628\u0627\u0642\u064a \u0627\u0644\u063a\u0631\u0641: ${r}`,
  kitchen_dining: () => '\u0627\u0644\u0645\u0637\u0628\u062e \u064a\u062c\u0628 \u0623\u0646 \u064a\u0644\u0627\u0635\u0642 \u0627\u0644\u0633\u0641\u0631\u0629',
  majlis_entrance: () => '\u0627\u0644\u0645\u062c\u0644\u0633 \u064a\u062c\u0628 \u0623\u0646 \u064a\u0643\u0648\u0646 \u0628\u062c\u0648\u0627\u0631 \u0627\u0644\u0645\u062f\u062e\u0644',
  majlis_bed: () => '\u0627\u0644\u0645\u062c\u0644\u0633 \u0644\u0627 \u064a\u062c\u0628 \u0623\u0646 \u064a\u0644\u0627\u0635\u0642 \u063a\u0631\u0641 \u0627\u0644\u0646\u0648\u0645',
  bed_bath: (r) => `\u0644\u0627 \u064a\u0648\u062c\u062f \u062d\u0645\u0627\u0645 \u0628\u062c\u0648\u0627\u0631: ${r}`,
}

/** Apply the proposed plan to the scene (fitted to the lot), and Undo exactly that. Needs a click. */
function PlanActions({
  plan,
  ar,
  onAsk,
}: {
  plan: Plan
  ar: boolean
  onAsk: (text: string) => void
}) {
  const [handle, setHandle] = useState<ApplyHandle | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const L = ar
    ? {
        apply: '\u062a\u0637\u0628\u064a\u0642 \u0639\u0644\u0649 \u0627\u0644\u0645\u062e\u0637\u0637',
        undo: '\u062a\u0631\u0627\u062c\u0639',
        done: '\u062a\u0645 \u0627\u0644\u062a\u0637\u0628\u064a\u0642',
        undone: '\u062a\u0645 \u0627\u0644\u062a\u0631\u0627\u062c\u0639',
        ask: '\u0627\u0637\u0644\u0628 \u062a\u0635\u062d\u064a\u062d \u0627\u0644\u0645\u0642\u0627\u0633\u0627\u062a',
        fitted: '\u062a\u0645 \u062a\u0635\u063a\u064a\u0631 \u0627\u0644\u0645\u062e\u0637\u0637 \u0625\u0644\u0649',
        toLot: '\u0644\u064a\u0646\u0627\u0633\u0628 \u0627\u0644\u0623\u0631\u0636',
      }
    : { apply: 'Apply to plan', undo: 'Undo', done: 'Applied', undone: 'Undone', ask: 'Ask to fix sizes', fitted: 'Scaled to', toLot: 'to fit the lot' }
  const fit = previewFit(plan)
  const shown = fit?.ok ? fit.plan : plan
  const check = validatePlan(shown)
  const warnings = check.ok ? check.warnings : []
  const design = checkDesign(shown)
  const ruleText = (v: Violation) => (ar ? RULE_AR[v.code](v.rooms.join('\u060c ')) : v.message)
  const fitLine =
    fit?.ok && fit.report.scale < 0.995
      ? `${L.fitted} ${Math.round(fit.report.scale * 100)}% ${L.toLot} (${fit.report.lotWidth.toFixed(0)} x ${fit.report.lotDepth.toFixed(0)} m, ${fit.report.totalAfter.toFixed(0)} m2)`
      : null
  const willAddLevel = upperLevelMissing(plan.level)
  const onApply = () => {
    const result = applyPlan(plan)
    if (result.ok) {
      setHandle(result.handle)
      setNote(`${L.done}: ${result.handle.names.length}`)
    } else {
      setNote(result.error)
    }
  }
  const onUndo = () => {
    if (!handle) return
    const result = undoPlan(handle)
    if (result.ok) {
      setHandle(null)
      setNote(L.undone)
    } else {
      setNote(result.error)
    }
  }
  const askText = () => {
    const lot = fit?.ok ? `The lot is ${fit.report.lotWidth.toFixed(0)} x ${fit.report.lotDepth.toFixed(0)} m. Rooms together must stay under 60% of it. ` : ''
    const rules = design.violations.length > 0 ? ` Also fix: ${design.violations.map((v) => v.message).join('; ')}.` : ''
    return `Please redo the plan with smaller rooms. ${lot}Fix these sizes: ${warnings.join('; ')}${rules}`
  }
  return (
    <div className="mt-2">
      {fit && !fit.ok ? <div className="mb-1 text-red-400">{fit.error}</div> : null}
      {fitLine ? <div className="mb-1 text-muted-foreground">{fitLine}</div> : null}
      {willAddLevel && !handle ? (
        <div className="mb-1 text-muted-foreground">
          {ar ? '\u0647\u0630\u0627 \u0645\u062e\u0637\u0637 \u0627\u0644\u062f\u0648\u0631 \u0627\u0644\u0639\u0644\u0648\u064a \u0648\u0644\u0627 \u064a\u0648\u062c\u062f \u062f\u0648\u0631 \u0641\u0648\u0642 \u0627\u0644\u0623\u0631\u0636\u064a. \u0633\u064a\u064f\u0636\u0627\u0641 \u062f\u0648\u0631 \u062c\u062f\u064a\u062f \u0639\u0646\u062f \u0627\u0644\u062a\u0637\u0628\u064a\u0642 \u0648\u064a\u062a\u0631\u0627\u062c\u0639 \u0645\u0639 \u0632\u0631 \u0627\u0644\u062a\u0631\u0627\u062c\u0639.' : 'This is an upper-floor plan and the scene has no level above the ground floor. Apply adds a new level, and Undo removes it.'}
        </div>
      ) : null}
      <div className="mb-1" dir="auto">
        {ar ? '\u0641\u062d\u0635 \u0627\u0644\u062a\u0635\u0645\u064a\u0645' : 'Design check'}: {design.score}/100
      </div>
      {design.violations.length > 0 ? (
        <ul className="mb-1 space-y-0.5 text-amber-400">
          {design.violations.map((v) => (
            <li key={`${v.code}-${v.rooms.join('|')}`}>{ruleText(v)}</li>
          ))}
        </ul>
      ) : null}
      {warnings.length > 0 ? (
        <ul className="mb-1 space-y-0.5 text-amber-400">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        {handle ? (
          <button className="rounded border border-border px-2 py-1 hover:bg-accent" onClick={onUndo} type="button">
            {L.undo}
          </button>
        ) : (
          <button
            className="rounded bg-primary px-2 py-1 text-primary-foreground disabled:opacity-50"
            disabled={fit?.ok === false}
            onClick={onApply}
            type="button"
          >
            {L.apply}
          </button>
        )}
        {(warnings.length > 0 || design.violations.length > 0) && !handle ? (
          <button className="rounded border border-border px-2 py-1 hover:bg-accent" onClick={() => onAsk(askText())} type="button">
            {L.ask}
          </button>
        ) : null}
      </div>
      {note ? (
        <div className="mt-1 text-muted-foreground" dir="auto">
          {note}
        </div>
      ) : null}
    </div>
  )
}
