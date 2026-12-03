'use client'

import { useState } from 'react'

interface ToolExecution {
  tool: string
  status: 'success' | 'error'
  details?: Record<string, unknown>
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  toolExecutions?: ToolExecution[]
}

export function PlanifyChatDrawer({ sceneId }: { sceneId: string }) {
  const [open, setOpen] = useState(true)
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [sceneVersion, setSceneVersion] = useState<number | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'أهلاً بك في مساعد Planify المعماري. اطلب مني إضافة أي فراغ للمخطط (مثل: "اعمل مجلس رجال 5×6 متر" أو "أضف منور تهوية 2×2").',
    },
  ])

  async function handleSend(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = input.trim()
    if (!trimmed || loading) return

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: trimmed,
    }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    try {
      const res = await fetch('/api/planify/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: `conv_${sceneId}`,
          sceneId,
          message: trimmed,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Request failed')
      }

      if (typeof data.sceneVersion === 'number') {
        setSceneVersion(data.sceneVersion)
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: data.message,
          toolExecutions: data.toolExecutions,
        },
      ])
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالمساعد'
      setMessages((prev) => [
        ...prev,
        { id: `err_${Date.now()}`, role: 'assistant', content: `⚠️ ${msg}` },
      ])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed right-4 bottom-4 z-50 flex flex-col items-end">
      {open && (
        <div
          dir="auto"
          className="mb-3 flex h-[480px] w-[360px] flex-col overflow-hidden rounded-2xl border border-border bg-background/95 shadow-2xl backdrop-blur"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div>
              <h3 className="font-semibold text-sm">Planify AI Architect</h3>
              <p className="text-muted-foreground text-xs">
                {sceneVersion !== null ? `Scene v${sceneVersion} • Live Sync` : 'Connected to Scene'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md px-2 py-1 text-muted-foreground text-xs hover:bg-accent"
            >
              ✕
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-muted/60 text-foreground'
                  }`}
                >
                  {m.content}
                </div>

                {m.toolExecutions && m.toolExecutions.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.toolExecutions.map((t, idx) => (
                      <span
                        key={idx}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                          t.status === 'success'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-red-500/15 text-red-600 dark:text-red-400'
                        }`}
                      >
                        {t.status === 'success' ? '✓' : '✕'} {t.tool}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="text-muted-foreground text-xs">جاري تحليل المخطط وتنفيذ الأمر...</div>
            )}
          </div>

          <form onSubmit={handleSend} className="border-t border-border p-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="اكتب أمرك المعماري هنا..."
                className="flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                className="rounded-xl bg-primary px-4 py-2 font-medium text-primary-foreground text-sm disabled:opacity-50"
              >
                إرسال
              </button>
            </div>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 font-medium text-primary-foreground text-sm shadow-lg transition hover:opacity-90"
      >
        <span>Planify AI</span>
      </button>
    </div>
  )
}
