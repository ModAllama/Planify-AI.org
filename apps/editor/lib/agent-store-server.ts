import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { openAgentSqlite } from './agent-sqlite'
import { type AgentStore, createAgentStore } from './agent-store'

/**
 * Where agent.db lives: next to pascal.db, never inside it, so upstream
 * migrations cannot touch our tables.
 *   PASCAL_AGENT_DB_PATH  exact file
 *   PASCAL_DB_PATH        its folder
 *   PASCAL_DATA_DIR       that folder
 *   Windows %APPDATA%\Pascal\data, XDG_DATA_HOME/pascal/data, ~/.pascal/data
 */
export function resolveAgentDbPath(env: Record<string, string | undefined> = process.env): string {
  if (env.PASCAL_AGENT_DB_PATH) return env.PASCAL_AGENT_DB_PATH
  if (env.PASCAL_DB_PATH) return join(dirname(env.PASCAL_DB_PATH), 'agent.db')
  if (env.PASCAL_DATA_DIR) return join(env.PASCAL_DATA_DIR, 'agent.db')
  if (process.platform === 'win32' && env.APPDATA) {
    return join(env.APPDATA, 'Pascal', 'data', 'agent.db')
  }
  if (env.XDG_DATA_HOME) return join(env.XDG_DATA_HOME, 'pascal', 'data', 'agent.db')
  return join(homedir(), '.pascal', 'data', 'agent.db')
}

let cached: Promise<AgentStore> | null = null

/** One store per server process. */
export function getAgentStore(): Promise<AgentStore> {
  if (!cached) {
    cached = (async () => {
      const file = resolveAgentDbPath()
      mkdirSync(dirname(file), { recursive: true })
      return createAgentStore(await openAgentSqlite(file))
    })().catch((error) => {
      cached = null
      throw error
    })
  }
  return cached
}
