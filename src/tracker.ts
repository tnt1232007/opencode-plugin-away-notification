// Tracks which chats are waiting on the person, and alerts once per wait after a delay.
// No OpenCode imports here, so the rules can be tested on their own.

export type Wait = { key: string; text: string }
export type Alert = { chatID: string; chat: string; project: string; waits: Wait[] }

type Entry = Wait & { dueAt: number; timer: ReturnType<typeof setTimeout> }
type Chat = { title: string; project: string; waits: Map<string, Entry> }

export type TrackerDeps = {
  delayMs: number
  send: (alert: Alert) => Promise<void>
  // True while a subagent of this chat still works: its result wakes the chat again.
  hasBusyChild: (chatID: string) => Promise<boolean>
}

export const FINISHED = "finished"

export class Tracker {
  deps: TrackerDeps
  private chats = new Map<string, Chat>()

  constructor(deps: TrackerDeps) {
    this.deps = deps
  }

  add(chatID: string, info: { title: string; project: string }, wait: Wait) {
    const chat = this.chats.get(chatID) ?? { ...info, waits: new Map<string, Entry>() }
    chat.title = info.title
    chat.project = info.project
    this.chats.set(chatID, chat)

    const old = chat.waits.get(wait.key)
    if (old) clearTimeout(old.timer)
    const timer = setTimeout(() => void this.fire(chatID, wait.key), this.deps.delayMs)
    timer.unref?.()
    chat.waits.set(wait.key, { ...wait, dueAt: Date.now() + this.deps.delayMs, timer })
  }

  // Clears one wait, or every wait of the chat.
  clear(chatID: string, key?: string) {
    const chat = this.chats.get(chatID)
    if (!chat) return
    for (const [id, entry] of chat.waits) {
      if (key !== undefined && id !== key) continue
      clearTimeout(entry.timer)
      chat.waits.delete(id)
    }
    if (chat.waits.size === 0) this.chats.delete(chatID)
  }

  private async fire(chatID: string, key: string) {
    const entry = this.chats.get(chatID)?.waits.get(key)
    if (!entry) return
    if (key === FINISHED && (await this.deps.hasBusyChild(chatID))) {
      if (this.chats.get(chatID)?.waits.get(key) === entry) this.clear(chatID, key)
      return
    }
    // Answered while the check ran.
    const chat = this.chats.get(chatID)
    if (!chat || chat.waits.get(key) !== entry) return

    // Everything the chat waits on right now goes out together, once.
    const waits = [...chat.waits.values()].map(({ key, text }) => ({ key, text }))
    this.clear(chatID)
    await this.deps.send({ chatID, chat: chat.title, project: chat.project, waits })
  }
}
