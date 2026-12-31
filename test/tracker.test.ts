import assert from "node:assert/strict"
import { test } from "node:test"
import { FINISHED, Tracker, type Alert } from "../src/tracker.ts"
import { describeFinished, describeForm, describePermission, toRequest } from "../src/format.ts"

import { stillWaiting } from "../src/t3.ts"

const info = { title: "Chat", project: "docker" }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function setup(busy = false) {
  const sent: Alert[] = []
  const tracker = new Tracker({
    delayMs: 40,
    send: async (alert) => void sent.push(alert),
    hasBusyChild: async () => busy,
  })
  return { sent, tracker }
}

test("alerts once after the delay", async () => {
  const { sent, tracker } = setup()
  tracker.add("a", info, { key: FINISHED, text: "done" })
  await sleep(15)
  assert.equal(sent.length, 0)
  await sleep(100)
  assert.equal(sent.length, 1)
})

test("a response before the delay cancels the alert", async () => {
  const { sent, tracker } = setup()
  tracker.add("a", info, { key: "q1", text: "?" })
  tracker.clear("a", "q1")
  await sleep(100)
  assert.equal(sent.length, 0)
})

test("answering one of two waits keeps the other", async () => {
  const { sent, tracker } = setup()
  tracker.add("a", info, { key: "p1", text: "one" })
  tracker.add("a", info, { key: "p2", text: "two" })
  tracker.clear("a", "p1")
  await sleep(100)
  assert.deepEqual(sent.map((alert) => alert.waits.map((wait) => wait.key)), [["p2"]])
})

test("several waits of one chat go out together, chats stay apart", async () => {
  const { sent, tracker } = setup()
  tracker.add("a", info, { key: "p1", text: "one" })
  tracker.add("a", info, { key: "p2", text: "two" })
  tracker.add("b", info, { key: "p3", text: "three" })
  await sleep(100)
  assert.deepEqual(sent.map((alert) => alert.waits.length).sort(), [1, 2])
})

test("a finished chat with a working subagent is not waiting on you, a question is", async () => {
  const { sent, tracker } = setup(true)
  tracker.add("a", info, { key: FINISHED, text: "done" })
  tracker.add("b", info, { key: "q1", text: "?" })
  await sleep(100)
  assert.deepEqual(sent.map((alert) => alert.waits[0]!.key), ["q1"])
})

test("messages", () => {
  const form = { title: "Questions", fields: [{ title: "Go", description: "Build it?", options: [{ label: "Yes" }, { label: "No" }] }] }
  assert.equal(describeForm(form), "❓ Question\nBuild it?\n1. Yes\n2. No")
  assert.equal(describePermission({ action: "shell", resources: ["git push"] }), "🔐 Approval: shell\ngit push")
  assert.equal(describePermission({ action: "arr_x", resources: ["*"] }), "🔐 Approval: arr_x")
  assert.ok(describeFinished("x".repeat(900) + "END").endsWith("END"))
  assert.equal(toRequest({ chatID: "a", chat: "C", project: "p", waits: [{ key: "k", text: "t" }] }, "tg").tag, "tg")
})

test("what was done in T3 decides what still waits", () => {
  const waits = [{ key: FINISHED, text: "done" }, { key: "q1", text: "?" }]
  const chat = { link: "l", closed: false, read: false }
  const keys = (state: typeof chat | undefined, readCancels = true) => stillWaiting(waits, state, readCancels).map((wait) => wait.key)
  assert.deepEqual(keys(undefined), [FINISHED, "q1"])
  assert.deepEqual(keys(chat), [FINISHED, "q1"])
  assert.deepEqual(keys({ ...chat, closed: true }), [])
  assert.deepEqual(keys({ ...chat, read: true }), ["q1"])
  assert.deepEqual(keys({ ...chat, read: true }, false), [FINISHED, "q1"])
})