import type { PaneState } from "./store"

// Pane status, same table as prototype v6 (STATUS): [dot/text class, label].
export type Status = "idle" | "thinking" | "tool" | "waiting" | "streaming" | "done" | "stopped" | "blocked"
export const STATUS: Record<Status, [string, string]> = {
  idle: ["", "rảnh"], thinking: ["run", "đang nghĩ"], tool: ["run", "đang chạy tool"], waiting: ["wait", "chờ bạn duyệt"],
  streaming: ["run", "đang trả lời"], done: ["ok", "xong"], stopped: ["", "đã dừng"], blocked: ["err", "không chạy được"],
}

export function statusOf(s: Pick<PaneState, "items" | "busy" | "done">): Status {
  const last = s.items.at(-1)
  if (s.busy) {
    if (s.items.some((it) => it.kind === "permission" && it.answer === undefined)) return "waiting"
    if (last?.kind === "tool" && last.result === undefined) return "tool"
    if (last?.kind === "assistant" && last.text) return "streaming"
    return "thinking"
  }
  if (last?.kind === "end") return last.interrupted ? "stopped" : "blocked"
  if (last?.kind === "warn" && last.noTarget) return "blocked"
  return s.done ? "done" : "idle"
}
