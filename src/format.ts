import type { Alert } from "./tracker.ts"

export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

type Field = { title?: unknown; description?: unknown; options?: readonly { label?: unknown; value?: unknown }[] }

// The question with its numbered options, so it can be thought over away from the screen.
export function describeForm(form: { title: string; fields: readonly unknown[] }) {
  const parts = (form.fields as Field[]).map((field) => {
    const question = [field.description, field.title].find((text) => typeof text === "string" && text) ?? form.title
    const options = (field.options ?? []).map((option, i) => `${i + 1}. ${String(option.label ?? option.value ?? "")}`)
    return [String(question), ...options].join("\n")
  })
  return `❓ Question\n${clip(parts.join("\n\n") || form.title, 900)}`
}

export function describePermission(request: { action: string; resources: readonly string[]; message?: string }) {
  const target = request.resources.filter((one) => one !== "*").join("\n")
  return `🔐 Approval: ${request.action}${target ? `\n${clip(target, 500)}` : ""}${request.message ? `\n${clip(request.message, 200)}` : ""}`
}

// The end of a reply says what is needed next, so keep that part.
export function describeFinished(reply: string | undefined) {
  const text = reply?.trim()
  if (!text) return "✅ Finished"
  return `✅ Finished\n${text.length > 500 ? `…${text.slice(-499)}` : text}`
}

export const describeFailed = (message: string) => `❌ Stopped with an error\n${clip(message, 400)}`

export function toRequest(alert: Alert, tag: string, link?: string) {
  return {
    title: `${alert.chat} · ${alert.project}`,
    body: clip(alert.waits.map((wait) => wait.text).join("\n\n"), 3000) + (link ? `\n\n👉 Open chat: ${link}` : ""),
    format: "text",
    type: "info",
    ...(tag ? { tag } : {}),
  }
}
