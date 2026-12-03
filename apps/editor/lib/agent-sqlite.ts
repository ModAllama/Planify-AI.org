// Minimal SQLite opener for the agent database. It mirrors the one the scene
// store uses (Bun's bun:sqlite, or Node's node:sqlite) but is kept here so this
// code does not depend on the built MCP package. The module names are loaded
// through a runtime import so the bundler never tries to resolve them.

type Binding = string | number | bigint | boolean | null | Uint8Array

export interface SqliteRunResult {
  changes: number | bigint
  lastInsertRowid: number | bigint
}

export interface SqliteStatement {
  all(...params: Binding[]): unknown[]
  get(...params: Binding[]): unknown
  run(...params: Binding[]): SqliteRunResult
}

export interface SqliteDatabase {
  exec(sql: string): void
  query(sql: string): SqliteStatement
  close(): void
}

const runtimeImport = new Function('name', 'return import(name)') as (
  name: string,
) => Promise<Record<string, unknown>>

export async function openAgentSqlite(filename: string): Promise<SqliteDatabase> {
  if ('Bun' in globalThis) {
    const mod = (await runtimeImport('bun:sqlite')) as {
      Database: new (
        file: string,
        options?: { create?: boolean; readwrite?: boolean },
      ) => SqliteDatabase
    }
    return new mod.Database(filename, { create: true, readwrite: true })
  }
  try {
    const mod = (await runtimeImport('node:sqlite')) as {
      DatabaseSync: new (
        file: string,
      ) => {
        exec(sql: string): void
        prepare(sql: string): SqliteStatement
        close(): void
      }
    }
    const db = new mod.DatabaseSync(filename)
    return {
      exec: (sql) => db.exec(sql),
      query: (sql) => {
        const stmt = db.prepare(sql)
        return {
          all: (...p) => stmt.all(...p),
          get: (...p) => stmt.get(...p),
          run: (...p) => stmt.run(...p),
        }
      },
      close: () => db.close(),
    }
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    throw new Error(
      `SQLite requires Bun or a Node runtime with node:sqlite support. Failed to open ${filename}: ${reason}`,
    )
  }
}
