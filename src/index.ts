import { Plugin } from "@opencode/plugin"
import { FINISHED, Tracker, type Alert } from "./tracker.ts"
import { stillWaiting, t3Chat } from "./t3.ts"
import { describeFailed, describeFinished, describeForm, describePermission, toRequest } from "./format.ts"

type Options = { url?: string; tag?: string; delaySeconds?: number; ignoreFinished?: string[]; t3Dir?: string; readCancels?: boolean }

// OpenCode loads one copy of a plugin per project folder, and each copy sees every chat's events.
// The copies share this state so an event counts once, and a timer survives its folder being unloaded.
// Bump VERSION with a code change: a new version starts with fresh state.
const VERSION = "0.3.0"
type Shared = {
  tracker: Tracker
  seen: Set<string>
  queue: Promise<void>
  // The latest reply text of each running chat.
  replies: Map<string, string>
  // Running subagents, each with the chat it works for.
  subagents: Map<string, string>
}
const KEY = Symbol.for(`opencode-plugin-away-notification@${VERSION}`)
const registry = globalThis as unknown as Record<symbol, Shared | undefined>

async function post(url: string, tag: string, alert: Alert, link?: string) {
  let problem = ""
  for (const waitMs of [0, 5_000, 30_000]) {
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toRequest(alert, tag, link)),
        signal: AbortSignal.timeout(15_000),
      })
      if (response.ok) return
      problem = `HTTP ${response.status}`
    } catch (error) {
      problem = String(error)
    }
  }
  console.error(`away-notification: alert not sent: ${problem}`)
}

export default Plugin.define({
  id: "away-notification",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as Options
    const url = options.url ?? ""
    if (!url) {
      console.error("away-notification: no url set, alerts are off")
      return
    }
    const ignored = new Set((options.ignoreFinished ?? []).map((title) => title.toLowerCase()))

    // A subagent's question belongs to the chat that started it.
    const rootOf = async (sessionID: string) => {
      let session = await ctx.session.get({ sessionID: sessionID as never })
      while (session.parentID) session = await ctx.session.get({ sessionID: session.parentID })
      return session
    }

    const deps = {
      delayMs: Math.max(0, options.delaySeconds ?? 120) * 1000,
      send: async (alert: Alert) => {
        const chat = await t3Chat(alert.chatID, options.t3Dir)
        const waits = stillWaiting(alert.waits, chat, options.readCancels ?? true)
        if (waits.length > 0) await post(url, options.tag ?? "", { ...alert, waits }, chat?.link)
      },
      hasBusyChild: async (chatID: string) => [...(registry[KEY]?.subagents.values() ?? [])].includes(chatID),
    }
    const shared = (registry[KEY] ??= {
      tracker: new Tracker(deps),
      seen: new Set(),
      queue: Promise.resolve(),
      replies: new Map(),
      subagents: new Map(),
    })
    shared.tracker.deps = deps
    const { tracker, replies, seen, subagents } = shared

    const add = async (sessionID: string, key: string, text: string) => {
      const root = await rootOf(sessionID)
      const project = root.location.directory.split(/[\\/]/).filter(Boolean).pop() ?? ""
      tracker.add(root.id, { title: root.title ?? "Untitled chat", project }, { key, text })
    }
    const clear = async (sessionID: string, key?: string) => tracker.clear((await rootOf(sessionID)).id, key)

    // A chat stopped by itself: finished, failed or timed out.
    const ended = async (sessionID: string, text: string, canIgnore: boolean) => {
      subagents.delete(sessionID)
      const session = await ctx.session.get({ sessionID: sessionID as never })
      if (session.parentID) return
      tracker.clear(session.id)
      if (canIgnore && ignored.has((session.title ?? "").toLowerCase())) return
      await add(sessionID, FINISHED, text)
    }

    const controller = new AbortController()
    const events = ctx.event.subscribe({
      types: [
        "form.created",
        "form.replied",
        "form.cancelled",
        "permission.asked",
        "permission.replied",
        "session.inbox.enqueued",
        "session.text.ended",
        "session.execution.started",
        "session.execution.succeeded",
        "session.execution.failed",
        "session.execution.interrupted",
        "session.archived",
        "session.deleted",
      ],
      signal: controller.signal,
    })
    type Event = typeof events extends AsyncIterable<infer T> ? T : never

    const handle = async (event: Event) => {
      switch (event.type) {
        case "form.created":
          return add(event.data.form.sessionID, event.data.form.id, describeForm(event.data.form))
        case "form.replied":
        case "form.cancelled":
          return clear(event.data.sessionID, event.data.id)
        case "permission.asked":
          return add(event.data.sessionID, event.data.id, describePermission(event.data))
        case "permission.replied":
          return clear(event.data.sessionID, event.data.requestID)
        case "session.inbox.enqueued":
          if (event.data.item.type === "user") await clear(event.data.sessionID)
          return
        case "session.text.ended":
          replies.set(event.data.sessionID, event.data.text)
          return
        case "session.execution.started": {
          replies.delete(event.data.sessionID)
          tracker.clear(event.data.sessionID, FINISHED)
          const root = await rootOf(event.data.sessionID)
          if (root.id !== event.data.sessionID) subagents.set(event.data.sessionID, root.id)
          return
        }
        case "session.execution.succeeded": {
          const reply = replies.get(event.data.sessionID)
          replies.delete(event.data.sessionID)
          return ended(event.data.sessionID, describeFinished(reply), true)
        }
        case "session.execution.failed":
          return ended(event.data.sessionID, describeFailed(event.data.error.message), false)
        case "session.execution.interrupted":
          subagents.delete(event.data.sessionID)
          // You pressed stop, or a newer message took over: you are there.
          if (event.data.reason === "inactivity") return ended(event.data.sessionID, "⏸️ Stopped: no activity", false)
          return tracker.clear(event.data.sessionID)
        case "session.archived":
        case "session.deleted":
          replies.delete(event.data.sessionID)
          subagents.delete(event.data.sessionID)
          return tracker.clear(event.data.sessionID)
      }
    }

    void (async () => {
      for await (const event of events) {
        if (seen.has(event.id)) continue
        seen.add(event.id)
        if (seen.size > 2_000) seen.delete(seen.values().next().value!)
        // One at a time, in order, so an answer is never handled before its question.
        shared.queue = shared.queue
          .then(() => handle(event))
          .catch((error) => console.error(`away-notification: ${event.type}: ${String(error)}`))
      }
    })().catch((error) => {
      if (!controller.signal.aborted) console.error(`away-notification: event stream ended: ${String(error)}`)
    })

    return () => controller.abort()
  },
})
