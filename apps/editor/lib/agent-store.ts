import type { SqliteDatabase } from './agent-sqlite'

export const DEFAULT_CONVERSATION_TITLE = 'New chat'

export type MessageRole = 'user' | 'assistant' | 'system'

export type ConversationRow = {
  id: string
  projectId: string
  title: string
  createdAt: string
  updatedAt: string
  archived: boolean
}

export type MessageRow = {
  id: string
  conversationId: string
  seq: number
  role: MessageRole
  content: string
  modelUsed: string | null
  usedFallback: boolean
  attempts: unknown[] | null
  createdAt: string
}

export type FeedbackKind = 'chat_correction' | 'manual_edit' | 'ignore_violation' | 'rating'

export type FeedbackRow = {
  id: string
  projectId: string
  conversationId: string | null
  messageId: string | null
  kind: FeedbackKind
  before: unknown
  after: unknown
  diff: unknown
  note: string | null
  accepted: boolean | null
  createdAt: string
}

const SCHEMA_VERSION = 1

const MIGRATIONS: Record<number, string> = {
  1: `
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX idx_conversations_project ON conversations (project_id, updated_at DESC);
    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      model_used TEXT,
      used_fallback INTEGER NOT NULL DEFAULT 0,
      attempts_json TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (conversation_id, seq)
    );
    CREATE TABLE feedback_records (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      conversation_id TEXT REFERENCES conversations (id) ON DELETE SET NULL,
      message_id TEXT REFERENCES messages (id) ON DELETE SET NULL,
      kind TEXT NOT NULL CHECK (kind IN ('chat_correction', 'manual_edit', 'ignore_violation', 'rating')),
      before_json TEXT,
      after_json TEXT,
      diff_json TEXT,
      note TEXT,
      accepted INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_feedback_project ON feedback_records (project_id, created_at DESC);
    CREATE TABLE project_settings (
      project_id TEXT PRIMARY KEY,
      learn_ok INTEGER NOT NULL DEFAULT 1
    );
  `,
}

function parseJson(text: unknown): unknown {
  if (typeof text !== 'string') return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

type Row = Record<string, unknown>

function toConversation(row: Row): ConversationRow {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    title: String(row.title),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    archived: row.archived === 1,
  }
}

function toMessage(row: Row): MessageRow {
  const attempts = parseJson(row.attempts_json)
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    seq: Number(row.seq),
    role: row.role as MessageRole,
    content: String(row.content),
    modelUsed: row.model_used === null ? null : String(row.model_used),
    usedFallback: row.used_fallback === 1,
    attempts: Array.isArray(attempts) ? attempts : null,
    createdAt: String(row.created_at),
  }
}

function toFeedback(row: Row): FeedbackRow {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    conversationId: row.conversation_id === null ? null : String(row.conversation_id),
    messageId: row.message_id === null ? null : String(row.message_id),
    kind: row.kind as FeedbackKind,
    before: parseJson(row.before_json),
    after: parseJson(row.after_json),
    diff: parseJson(row.diff_json),
    note: row.note === null ? null : String(row.note),
    accepted: row.accepted === null ? null : row.accepted === 1,
    createdAt: String(row.created_at),
  }
}

function json(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value)
}

export function migrateAgentDb(db: SqliteDatabase): void {
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
  const row = db.query('SELECT MAX(version) AS v FROM schema_version').get() as Row | undefined
  let current = row && row.v !== null && row.v !== undefined ? Number(row.v) : 0
  if (current > SCHEMA_VERSION) {
    throw new Error(`agent.db is from a newer version (${current}); refusing to open it`)
  }
  while (current < SCHEMA_VERSION) {
    const next = current + 1
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[next] as string)
      db.query('INSERT INTO schema_version (version) VALUES (?)').run(next)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    current = next
  }
}

export type AppendMessageInput = {
  conversationId: string
  role: MessageRole
  content: string
  modelUsed?: string | null
  usedFallback?: boolean
  attempts?: unknown[] | null
}

export type AddFeedbackInput = {
  projectId: string
  conversationId?: string | null
  messageId?: string | null
  kind: FeedbackKind
  before?: unknown
  after?: unknown
  diff?: unknown
  note?: string | null
}

export function createAgentStore(db: SqliteDatabase, now: () => Date = () => new Date()) {
  migrateAgentDb(db)
  // Strictly increasing timestamps, so "latest" never depends on a same-millisecond tie.
  let lastMs = 0
  const stamp = () => {
    lastMs = Math.max(now().getTime(), lastMs + 1)
    return new Date(lastMs).toISOString()
  }
  const newId = (prefix: string) => `${prefix}_${crypto.randomUUID()}`

  function inTransaction<T>(work: () => T): T {
    db.exec('BEGIN')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function getConversation(id: string): ConversationRow | null {
    const row = db.query('SELECT * FROM conversations WHERE id = ?').get(id) as Row | undefined
    return row ? toConversation(row) : null
  }

  return {
    createConversation(projectId: string, title = DEFAULT_CONVERSATION_TITLE): ConversationRow {
      const id = newId('conv')
      const at = stamp()
      db.query(
        'INSERT INTO conversations (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ).run(id, projectId, title, at, at)
      return getConversation(id) as ConversationRow
    },

    getConversation,

    latestConversation(projectId: string): ConversationRow | null {
      const row = db
        .query(
          'SELECT * FROM conversations WHERE project_id = ? AND archived = 0 ORDER BY updated_at DESC, rowid DESC LIMIT 1',
        )
        .get(projectId) as Row | undefined
      return row ? toConversation(row) : null
    },

    listConversations(projectId: string): ConversationRow[] {
      return (
        db
          .query(
            'SELECT * FROM conversations WHERE project_id = ? AND archived = 0 ORDER BY updated_at DESC, rowid DESC',
          )
          .all(projectId) as Row[]
      ).map(toConversation)
    },

    renameConversation(id: string, title: string): void {
      db.query('UPDATE conversations SET title = ? WHERE id = ?').run(title, id)
    },

    deleteConversation(id: string): boolean {
      const result = db.query('DELETE FROM conversations WHERE id = ?').run(id)
      return Number(result.changes) > 0
    },

    appendMessage(input: AppendMessageInput): MessageRow {
      return inTransaction(() => {
        if (!getConversation(input.conversationId)) {
          throw new Error(`Unknown conversation ${input.conversationId}`)
        }
        const last = db
          .query('SELECT MAX(seq) AS s FROM messages WHERE conversation_id = ?')
          .get(input.conversationId) as Row
        const seq = (last.s === null || last.s === undefined ? 0 : Number(last.s)) + 1
        const id = newId('msg')
        const at = stamp()
        db.query(
          `INSERT INTO messages
             (id, conversation_id, seq, role, content, model_used, used_fallback, attempts_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          input.conversationId,
          seq,
          input.role,
          input.content,
          input.modelUsed ?? null,
          input.usedFallback ? 1 : 0,
          json(input.attempts),
          at,
        )
        db.query('UPDATE conversations SET updated_at = ? WHERE id = ?').run(
          at,
          input.conversationId,
        )
        return toMessage(db.query('SELECT * FROM messages WHERE id = ?').get(id) as Row)
      })
    },

    listMessages(conversationId: string, options: { limit?: number } = {}): MessageRow[] {
      const limit = options.limit && options.limit > 0 ? Math.floor(options.limit) : 1000
      const rows = db
        .query(
          'SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq ASC',
        )
        .all(conversationId, limit) as Row[]
      return rows.map(toMessage)
    },

    /** The last `maxMessages` turns, as the model should see them. */
    promptWindow(conversationId: string, maxMessages: number) {
      return this.listMessages(conversationId, { limit: maxMessages })
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
    },

    addFeedback(input: AddFeedbackInput): FeedbackRow {
      const id = newId('fb')
      db.query(
        `INSERT INTO feedback_records
           (id, project_id, conversation_id, message_id, kind, before_json, after_json, diff_json, note, accepted, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      ).run(
        id,
        input.projectId,
        input.conversationId ?? null,
        input.messageId ?? null,
        input.kind,
        json(input.before),
        json(input.after),
        json(input.diff),
        input.note ?? null,
        stamp(),
      )
      return toFeedback(db.query('SELECT * FROM feedback_records WHERE id = ?').get(id) as Row)
    },

    listFeedback(projectId: string, options: { limit?: number } = {}): FeedbackRow[] {
      const limit = options.limit && options.limit > 0 ? Math.floor(options.limit) : 500
      return (
        db
          .query(
            'SELECT * FROM feedback_records WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
          )
          .all(projectId, limit) as Row[]
      ).map(toFeedback)
    },

    setFeedbackAccepted(id: string, accepted: boolean | null): void {
      db.query('UPDATE feedback_records SET accepted = ? WHERE id = ?').run(
        accepted === null ? null : accepted ? 1 : 0,
        id,
      )
    },

    getLearnOk(projectId: string): boolean {
      const row = db
        .query('SELECT learn_ok FROM project_settings WHERE project_id = ?')
        .get(projectId) as Row | undefined
      return row ? row.learn_ok === 1 : true
    },

    setLearnOk(projectId: string, value: boolean): void {
      db.query(
        `INSERT INTO project_settings (project_id, learn_ok) VALUES (?, ?)
         ON CONFLICT (project_id) DO UPDATE SET learn_ok = excluded.learn_ok`,
      ).run(projectId, value ? 1 : 0)
    },

    exportProject(projectId: string) {
      const conversations = this.listConversations(projectId).map((c) => ({
        ...c,
        messages: this.listMessages(c.id),
      }))
      return { projectId, conversations, feedback: this.listFeedback(projectId, { limit: 100000 }) }
    },

    /** Delete everything stored for a project: chats, feedback and settings. */
    deleteProjectData(projectId: string): void {
      inTransaction(() => {
        db.query('DELETE FROM feedback_records WHERE project_id = ?').run(projectId)
        db.query('DELETE FROM conversations WHERE project_id = ?').run(projectId)
        db.query('DELETE FROM project_settings WHERE project_id = ?').run(projectId)
      })
    },

    close(): void {
      db.close()
    },
  }
}

export type AgentStore = ReturnType<typeof createAgentStore>
