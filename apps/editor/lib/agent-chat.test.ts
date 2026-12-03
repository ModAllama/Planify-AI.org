import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { handleChatDelete, handleChatGet, handleChatPost } from './agent-chat'
import type { SqliteDatabase } from './agent-sqlite'
import { createAgentStore } from './agent-store'
import type { ChatMessage, ChatResult } from './llm'

const store = () => createAgentStore(new Database(':memory:') as unknown as SqliteDatabase)

const ok = (reply: string, model = 'main/model', usedFallback = false): ChatResult => ({
  ok: true,
  model,
  reply,
  usedFallback,
  attempts: [{ model, ok: true, status: 200, reason: 'ok', latencyMs: 5 }],
})

test('a message creates a chat, saves both turns and records the model', async () => {
  const s = store()
  const seen: ChatMessage[][] = []
  const res = await handleChatPost(s, { projectId: 'p1', message: 'مرحبا' }, async (m) => {
    seen.push(m)
    return ok('أهلا', 'second/model', true)
  })
  expect(res.status).toBe(200)
  const body = res.body as { assistantMessage: { modelUsed: string; usedFallback: boolean } }
  expect(body.assistantMessage.modelUsed).toBe('second/model')
  expect(body.assistantMessage.usedFallback).toBe(true)
  expect(seen[0]?.[0]?.role).toBe('system')
  expect(seen[0]?.at(-1)).toEqual({ role: 'user', content: 'مرحبا' })
  const history = handleChatGet(s, 'p1', null).body as {
    messages: unknown[]
    conversation: { title: string }
  }
  expect(history.messages.length).toBe(2)
  expect(history.conversation.title).toBe('مرحبا')
})

test('the next message continues the same chat and sends earlier turns', async () => {
  const s = store()
  await handleChatPost(s, { projectId: 'p1', message: 'one' }, async () => ok('r1'))
  let sent: ChatMessage[] = []
  await handleChatPost(s, { projectId: 'p1', message: 'two' }, async (m) => {
    sent = m
    return ok('r2')
  })
  expect(sent.map((m) => m.content).slice(1)).toEqual(['one', 'r1', 'two'])
  expect(s.listConversations('p1').length).toBe(1)
})

test('newConversation starts a separate chat', async () => {
  const s = store()
  await handleChatPost(s, { projectId: 'p1', message: 'one' }, async () => ok('r1'))
  await handleChatPost(s, { projectId: 'p1', message: 'two', newConversation: true }, async () =>
    ok('r2'),
  )
  expect(s.listConversations('p1').length).toBe(2)
})

test('when every model fails the question is kept and the attempts are returned', async () => {
  const s = store()
  const res = await handleChatPost(s, { projectId: 'p1', message: 'hello' }, async () => ({
    ok: false,
    error: 'No model produced a reply',
    attempts: [{ model: 'm', ok: false, status: 429, reason: 'rate_limited', latencyMs: 3 }],
  }))
  expect(res.status).toBe(502)
  const saved = handleChatGet(s, 'p1', null).body as { messages: { role: string }[] }
  expect(saved.messages.map((m) => m.role)).toEqual(['user'])
})

test('bad input and other projects chats are refused', async () => {
  const s = store()
  const none = async () => ok('x')
  expect((await handleChatPost(s, { projectId: 'p 1', message: 'x' }, none)).status).toBe(400)
  expect((await handleChatPost(s, { projectId: 'p1', message: '   ' }, none)).status).toBe(400)
  expect(
    (await handleChatPost(s, { projectId: 'p1', message: 'x'.repeat(8001) }, none)).status,
  ).toBe(400)
  const first = await handleChatPost(s, { projectId: 'p1', message: 'x' }, none)
  const id = (first.body as { conversationId: string }).conversationId
  expect(
    (await handleChatPost(s, { projectId: 'p2', conversationId: id, message: 'y' }, none)).status,
  ).toBe(404)
  expect(handleChatGet(s, 'p2', id).status).toBe(404)
  expect(handleChatDelete(s, 'p2', id).status).toBe(404)
  expect(handleChatGet(s, null, null).status).toBe(400)
})

test('delete removes a chat of the same project', async () => {
  const s = store()
  const first = await handleChatPost(s, { projectId: 'p1', message: 'x' }, async () => ok('r'))
  const id = (first.body as { conversationId: string }).conversationId
  expect(handleChatDelete(s, 'p1', id).status).toBe(200)
  expect((handleChatGet(s, 'p1', null).body as { conversation: unknown }).conversation).toBeNull()
})
