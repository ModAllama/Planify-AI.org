'use client'

import type { ChatSettings } from '@/lib/chat-settings'

type Conv = { id: string; title: string }

/** The chat's settings page. It opens in the chat area: model, what the agent may do, and the conversation history. */
export function ChatSettingsView(props: {
  ar: boolean
  settings: ChatSettings
  onSettings: (s: ChatSettings) => void
  modelChoice: string
  serverModel: string | null
  modelList: string[]
  onPickModel: (m: string) => void
  convs: Conv[]
  currentId: string | null
  onOpenConv: (id: string) => void
  onDeleteConv: (id: string) => void
  onNew: () => void
  onClose: () => void
}) {
  const { ar } = props
  const L = ar
    ? {
        title: '\u0625\u0639\u062f\u0627\u062f\u0627\u062a \u0633\u0646\u062f',
        back: '\u0631\u062c\u0648\u0639 \u0644\u0644\u0645\u062d\u0627\u062f\u062b\u0629',
        model: '\u0627\u0644\u0645\u0648\u062f\u064a\u0644',
        auto: '\u062a\u0644\u0642\u0627\u0626\u064a',
        perms: '\u0645\u0627 \u064a\u064f\u0633\u0645\u062d \u0644\u0633\u0646\u062f \u0628\u0647',
        intake: '\u0623\u0633\u0626\u0644\u0629 \u0627\u0644\u0628\u062f\u0627\u064a\u0629 \u0642\u0628\u0644 \u0643\u0644 \u062a\u0635\u0645\u064a\u0645',
        attach: '\u0642\u0628\u0648\u0644 \u0627\u0644\u0635\u0648\u0631 \u0648\u0645\u0644\u0641\u0627\u062a PDF \u0641\u064a \u0627\u0644\u0631\u0633\u0627\u0626\u0644',
        note: '\u0633\u0646\u062f \u0644\u0627 \u064a\u0639\u062f\u0651\u0644 \u0627\u0644\u0645\u062e\u0637\u0637 \u062f\u0648\u0646 \u0636\u063a\u0637\u0643 \u0639\u0644\u0649 \u0632\u0631 \u0627\u0644\u062a\u0637\u0628\u064a\u0642. \u0647\u0630\u0627 \u062b\u0627\u0628\u062a \u0648\u0644\u064a\u0633 \u062e\u064a\u0627\u0631\u0627\u064b.',
        history: '\u0633\u062c\u0644 \u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0627\u062a',
        none: '\u0644\u0627 \u062a\u0648\u062c\u062f \u0645\u062d\u0627\u062f\u062b\u0627\u062a \u0628\u0639\u062f.',
        fresh: '\u0645\u062d\u0627\u062f\u062b\u0629 \u062c\u062f\u064a\u062f\u0629',
        del: '\u062d\u0630\u0641',
      }
    : {
        title: 'Sanad settings',
        back: 'Back to chat',
        model: 'Model',
        auto: 'Auto',
        perms: 'What Sanad may do',
        intake: 'Opening questions before every design',
        attach: 'Accept images and PDFs in messages',
        note: 'Sanad never changes the plan without you pressing Apply. That is fixed, not a switch.',
        history: 'Conversation history',
        none: 'No conversations yet.',
        fresh: 'New conversation',
        del: 'Delete',
      }
  const box = 'rounded-xl border border-border bg-card p-3'
  const toggle = (on: boolean) => (
    <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-border'}`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'start-[1.125rem]' : 'start-0.5'}`} />
    </span>
  )
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto" dir={ar ? 'rtl' : 'ltr'}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{L.title}</span>
        <button className="rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-accent" onClick={props.onClose} type="button">
          {L.back}
        </button>
      </div>
      <div className={box}>
        <div className="mb-1.5 font-medium text-xs">{L.model}</div>
        <select
          className="w-full min-w-0 rounded-lg border border-border bg-background px-2 py-1.5 text-xs"
          dir="ltr"
          onChange={(e) => props.onPickModel(e.target.value)}
          value={props.modelChoice}
        >
          <option value="">{L.auto + (props.serverModel ? ` \u00b7 ${props.serverModel}` : '')}</option>
          {props.modelList
            .filter((m) => m !== props.serverModel)
            .map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
        </select>
      </div>
      <div className={box}>
        <div className="mb-2 font-medium text-xs">{L.perms}</div>
        <div className="space-y-2.5 text-xs">
          <button className="flex w-full items-center justify-between gap-3 text-start" onClick={() => props.onSettings({ ...props.settings, intake: !props.settings.intake })} type="button">
            <span>{L.intake}</span>
            {toggle(props.settings.intake)}
          </button>
          <button className="flex w-full items-center justify-between gap-3 text-start" onClick={() => props.onSettings({ ...props.settings, attachments: !props.settings.attachments })} type="button">
            <span>{L.attach}</span>
            {toggle(props.settings.attachments)}
          </button>
        </div>
        <p className="mt-2.5 text-muted-foreground text-xs">{L.note}</p>
      </div>
      <div className={box}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="font-medium text-xs">{L.history}</span>
          <button className="rounded-lg border border-border px-2 py-0.5 text-xs hover:bg-accent" onClick={props.onNew} type="button">
            {L.fresh}
          </button>
        </div>
        {props.convs.length === 0 ? <div className="text-muted-foreground text-xs">{L.none}</div> : null}
        <ul className="space-y-1">
          {props.convs.map((c) => (
            <li className="flex items-center gap-1" key={c.id}>
              <button
                className={`min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-start text-xs hover:bg-accent ${c.id === props.currentId ? 'bg-accent' : ''}`}
                dir="auto"
                onClick={() => props.onOpenConv(c.id)}
                type="button"
              >
                {c.title}
              </button>
              <button
                aria-label={L.del}
                className="shrink-0 rounded-lg px-2 py-1 text-muted-foreground text-xs hover:bg-accent hover:text-foreground"
                onClick={() => props.onDeleteConv(c.id)}
                title={L.del}
                type="button"
              >
                {'\u00d7'}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
