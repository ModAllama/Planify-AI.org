import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAgentSqlite, type SqliteDatabase } from './agent-sqlite'
import { createAgentStore } from './agent-store'
import { resolveAgentDbPath } from './agent-store-server'

function memory() {
  return createAgentStore(new Database(':memory:') as unknown as SqliteDatabase)
}

test('messages keep their order and the model that answered', () => {
  const store = memory()
  const conv = store.createConversation('p1')
  store.appendMessage({ conversationId: conv.id, role: 'user', content: 'hello' })
  store.appendMessage({
    conversationId: conv.id,
    role: 'assistant',
    content: 'hi',
    modelUsed: 'second/model',
    usedFallback: true,
    attempts: [{ model: 'main/model', reason: 'rate_limited' }],
  })
  const messages = store.listMessages(conv.id)
  expect(messages.map((m) => [m.seq, m.role])).toEqual([
    [1, 'user'],
    [2, 'assistant'],
  ])
  expect(messages[1]?.modelUsed).toBe('second/model')
  expect(messages[1]?.usedFallback).toBe(true)
  expect(messages[1]?.attempts).toEqual([{ model: 'main/model', reason: 'rate_limited' }])
  expect(messages[0]?.attempts).toBeNull()
})

test('history is per project and the latest chat is found by activity', () => {
  const store = memory()
  const a = store.createConversation('p1', 'A')
  const b = store.createConversation('p1', 'B')
  store.createConversation('p2', 'other project')
  store.appendMessage({ conversationId: a.id, role: 'user', content: 'x' })
  expect(store.latestConversation('p1')?.id).toBe(a.id)
  store.appendMessage({ conversationId: b.id, role: 'user', content: 'y' })
  expect(store.latestConversation('p1')?.id).toBe(b.id)
  expect(store.listConversations('p1').length).toBe(2)
  expect(store.latestConversation('nobody')).toBeNull()
})

test('the prompt window is the last N turns, oldest first', () => {
  const store = memory()
  const conv = store.createConversation('p1')
  for (let i = 1; i <= 6; i++) {
    store.appendMessage({
      conversationId: conv.id,
      role: i % 2 ? 'user' : 'assistant',
      content: `m${i}`,
    })
  }
  expect(store.promptWindow(conv.id, 3).map((m) => m.content)).toEqual(['m4', 'm5', 'm6'])
})

test('unknown conversation is rejected and nothing is written', () => {
  const store = memory()
  expect(() =>
    store.appendMessage({ conversationId: 'nope', role: 'user', content: 'x' }),
  ).toThrow()
})

test('deleting a conversation removes its messages and keeps feedback, unlinked', () => {
  const store = memory()
  const conv = store.createConversation('p1')
  const msg = store.appendMessage({ conversationId: conv.id, role: 'assistant', content: 'plan' })
  const fb = store.addFeedback({
    projectId: 'p1',
    conversationId: conv.id,
    messageId: msg.id,
    kind: 'chat_correction',
    before: { rooms: 3 },
    after: { rooms: 4 },
    note: 'needs a fourth bedroom',
  })
  expect(store.deleteConversation(conv.id)).toBe(true)
  expect(store.listMessages(conv.id)).toEqual([])
  const kept = store.listFeedback('p1')
  expect(kept.length).toBe(1)
  expect(kept[0]?.id).toBe(fb.id)
  expect(kept[0]?.conversationId).toBeNull()
  expect(kept[0]?.before).toEqual({ rooms: 3 })
})

test('feedback can be accepted, rejected or cleared; learn flag defaults on', () => {
  const store = memory()
  const fb = store.addFeedback({ projectId: 'p1', kind: 'rating', note: 'good' })
  expect(fb.accepted).toBeNull()
  store.setFeedbackAccepted(fb.id, false)
  expect(store.listFeedback('p1')[0]?.accepted).toBe(false)
  store.setFeedbackAccepted(fb.id, true)
  expect(store.listFeedback('p1')[0]?.accepted).toBe(true)
  expect(store.getLearnOk('p1')).toBe(true)
  store.setLearnOk('p1', false)
  expect(store.getLearnOk('p1')).toBe(false)
})

test('export and delete cover chats, feedback and settings of one project only', () => {
  const store = memory()
  const c1 = store.createConversation('p1')
  const c2 = store.createConversation('p2')
  store.appendMessage({ conversationId: c1.id, role: 'user', content: 'a' })
  store.appendMessage({ conversationId: c2.id, role: 'user', content: 'b' })
  store.addFeedback({ projectId: 'p1', kind: 'manual_edit' })
  store.setLearnOk('p1', false)
  const exported = store.exportProject('p1')
  expect(exported.conversations.length).toBe(1)
  expect(exported.conversations[0]?.messages.length).toBe(1)
  expect(exported.feedback.length).toBe(1)
  store.deleteProjectData('p1')
  expect(store.exportProject('p1').conversations).toEqual([])
  expect(store.listFeedback('p1')).toEqual([])
  expect(store.getLearnOk('p1')).toBe(true)
  expect(store.exportProject('p2').conversations.length).toBe(1)
})

test('history survives closing and reopening the database file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-db-'))
  try {
    const file = join(dir, 'agent.db')
    const first = createAgentStore(await openAgentSqlite(file))
    const conv = first.createConversation('p1', 'kept')
    first.appendMessage({ conversationId: conv.id, role: 'user', content: 'مرحبا' })
    first.close()
    const second = createAgentStore(await openAgentSqlite(file))
    expect(second.latestConversation('p1')?.title).toBe('kept')
    expect(second.listMessages(conv.id)[0]?.content).toBe('مرحبا')
    second.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a database from a newer version is refused', async () => {
  const db = new Database(':memory:') as unknown as SqliteDatabase
  db.exec('CREATE TABLE schema_version (version INTEGER NOT NULL)')
  db.exec('INSERT INTO schema_version VALUES (99)')
  expect(() => createAgentStore(db)).toThrow()
})

test('agent.db sits next to pascal.db and can be overridden', () => {
  expect(resolveAgentDbPath({ PASCAL_AGENT_DB_PATH: '/x/a.db' })).toBe('/x/a.db')
  expect(resolveAgentDbPath({ PASCAL_DB_PATH: join('/d', 'pascal.db') })).toBe(
    join('/d', 'agent.db'),
  )
  expect(resolveAgentDbPath({ PASCAL_DATA_DIR: '/data' })).toBe(join('/data', 'agent.db'))
})
