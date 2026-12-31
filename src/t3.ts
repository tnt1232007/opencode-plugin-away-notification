import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { FINISHED, type Wait } from "./tracker.ts"

type Row = { thread_id: string; thread: string; status: string | null; completed_at: string | null }

export type T3Chat = {
  // The link T3's own "Copy thread" makes. Phones open it in the T3 app, browsers on app.t3.codes.
  link: string
  // Settled, snoozed, archived or deleted.
  closed: boolean
  // T3 showed the end of the latest turn in a focused window or on the phone.
  read: boolean
}

// T3 Code keeps which OpenCode session belongs to which of its threads, and what the person did with a thread,
// only in its own database.
const QUERY = `SELECT t.thread_id, t.payload_json AS thread, r.status, r.completed_at
  FROM orchestration_v2_projection_provider_threads p
  JOIN orchestration_v2_projection_threads t ON t.thread_id = p.thread_id
  LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id = t.thread_id
  WHERE json_extract(p.payload_json, '$.nativeThreadRef.nativeId') = ?
  ORDER BY p.updated_at DESC, r.ordinal DESC LIMIT 1`

async function queryThread(file: string, sessionID: string) {
  if ("Bun" in globalThis) {
    const name = "bun:sqlite"
    const { Database } = await import(name)
    const db = new Database(file, { readonly: true })
    try {
      return db.query(QUERY).get(sessionID) as Row | null
    } finally {
      db.close()
    }
  }
  const { DatabaseSync } = await import("node:sqlite")
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(QUERY).get(sessionID) as Row | undefined
  } finally {
    db.close()
  }
}

// Undefined for a chat that was not started in T3 Code.
export async function t3Chat(sessionID: string, t3Dir = join(homedir(), ".t3")): Promise<T3Chat | undefined> {
  const data = join(t3Dir, "userdata")
  const file = join(data, "statev2.sqlite")
  if (!existsSync(file)) return undefined
  try {
    const row = await queryThread(file, sessionID)
    if (!row) return undefined
    const environment = readFileSync(join(data, "environment-id"), "utf8").trim()
    const thread = JSON.parse(row.thread) as Record<string, string | null | undefined>
    const time = (value: string | null | undefined) => (value ? Date.parse(value) : NaN)
    return {
      link: `https://app.t3.codes/threads/${encodeURIComponent(environment)}/${encodeURIComponent(row.thread_id)}`,
      closed: Boolean(thread.settledAt || thread.archivedAt || thread.deletedAt) || time(thread.snoozedUntil) > Date.now(),
      // T3 marks a thread unread by setting this just before the turn's end.
      read: row.status !== "running" && time(thread.lastVisitedAt) >= time(row.completed_at),
    }
  } catch (error) {
    // A T3 update may change its database: the alert still goes out, without the link.
    console.error(`away-notification: cannot read T3's database: ${String(error)}`)
    return undefined
  }
}

// What still needs the person. Reading settles a finished turn, but a question or approval still blocks the agent.
export function stillWaiting(waits: Wait[], chat: T3Chat | undefined, readCancels: boolean) {
  if (!chat) return waits
  if (chat.closed) return []
  return chat.read && readCancels ? waits.filter((wait) => wait.key !== FINISHED) : waits
}
