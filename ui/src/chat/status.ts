import type { PaneState } from "./store"

// Pane status, same table as prototype v6 (STATUS): [dot/text class, label].
export type Status = "idle" | "thinking" | "tool" | "waiting" | "streaming" | "done" | "stopped" | "blocked"
export const STATUS: Record<Status, [string, string]> = {
  idle: ["", "idle"], thinking: ["run", "thinking"], tool: ["run", "running tool"], waiting: ["wait", "waiting for you"],
  streaming: ["run", "responding"], done: ["ok", "done"], stopped: ["", "stopped"], blocked: ["err", "can't run"],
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
