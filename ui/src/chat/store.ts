import type { ChatEvent } from "./types"

// What one pane draws. Rebuilt from events, so a snapshot after reload gives the same picture.
export type Item =
  | { kind: "user"; text: string; images?: string[] } // images: data URLs of pasted images
  | { kind: "assistant"; text: string; thinking: string; profile?: string; model?: string; thinkStart?: number; thinkEnd?: number }
  | { kind: "tool"; id: string; name: string; input: unknown; result?: string; isError?: boolean; start?: number; end?: number }
  | { kind: "permission"; requestId: string; tool: string; input: unknown; description?: string; rule?: string; answer?: boolean; always?: string; auto?: boolean }
  | { kind: "notice"; text: string }
  | { kind: "end"; interrupted: boolean; error?: string }
  | { kind: "switch"; from: string; to: string; pct?: number; reason?: "threshold" | "pin" }
  | { kind: "model"; model: string }
  | { kind: "effort"; effort: string | null }
  | { kind: "mode"; mode: string; from: string }
  | { kind: "warn"; profile: string; pct: number; noTarget?: boolean }

export interface PaneState {
  items: Item[]
  busy: boolean
  sessionId?: string
  model?: string
  profile?: string // from the latest init: the account the next answer runs on
  done?: boolean // last turn finished without error
  durationMs?: number // of the last finished turn
  quota?: { fiveHour?: number; sevenDay?: number }
  mode?: string // permission mode last reported (claude init/status or ccx); none yet = the chat's saved mode
}

const EMPTY: PaneState = { items: [], busy: false }

// `now` is passed only for live events, so thinking time is shown only when it was measured.
export function reduce(s: PaneState, e: ChatEvent, now?: number): PaneState {
  const items = s.items
  const last = items.at(-1)
  const replaceLast = (it: Item) => [...items.slice(0, -1), it]
  switch (e.type) {
    case "init": return { ...s, sessionId: e.sessionId, model: e.model ?? s.model, profile: e.profile ?? s.profile }
    case "user": return { ...s, done: false, durationMs: undefined, items: [...items, { kind: "user", text: e.text, ...(e.images?.length ? { images: e.images } : {}) }] }
    case "text":
    case "thinking": {
      const a: Extract<Item, { kind: "assistant" }> = last?.kind === "assistant" ? { ...last } : { kind: "assistant", text: "", thinking: "", profile: s.profile, model: s.model }
      if (e.type === "thinking") { a.thinking += e.text; if (now !== undefined && a.thinkStart === undefined) a.thinkStart = now }
      else { if (now !== undefined && a.thinkStart !== undefined && a.thinkEnd === undefined) a.thinkEnd = now; a.text += e.text }
      return { ...s, items: last?.kind === "assistant" ? replaceLast(a) : [...items, a] }
    }
    case "tool_use": return { ...s, items: [...items, { kind: "tool", id: e.id, name: e.name, input: e.input, start: now }] }
    case "tool_result":
      return { ...s, items: items.map((it) => (it.kind === "tool" && it.id === e.id ? { ...it, result: e.content, isError: e.isError, end: it.start !== undefined ? now : undefined } : it)) }
    case "permission":
      return { ...s, items: [...items, { kind: "permission", requestId: e.requestId, tool: e.tool, input: e.input, description: e.description, rule: e.rule }] }
    case "permission_answered":
      return { ...s, items: items.map((it) => (it.kind === "permission" && it.requestId === e.requestId ? { ...it, answer: e.allow, always: e.rule, auto: e.auto } : it)) }
    case "notice": return { ...s, items: [...items, { kind: "notice", text: e.text }] }
    case "result": {
      const t = { ...s, durationMs: e.durationMs, done: !e.interrupted && !e.error }
      return e.interrupted || e.error ? { ...t, items: [...items, { kind: "end", interrupted: e.interrupted, error: e.error }] } : t
    }
    case "switch": return { ...s, quota: undefined, profile: e.to, items: [...items, { kind: "switch", from: e.from, to: e.to, pct: e.pct, reason: e.reason }] }
    case "model": {
      // Picking again before the next turn replaces the pending divider instead of stacking them.
      if (last?.kind === "model") return { ...s, items: replaceLast({ kind: "model", model: e.model }) }
      return { ...s, items: [...items, { kind: "model", model: e.model }] }
    }
    case "effort": {
      if (last?.kind === "effort") return { ...s, items: replaceLast({ kind: "effort", effort: e.effort }) }
      return { ...s, items: [...items, { kind: "effort", effort: e.effort }] }
    }
    case "mode": {
      // ccx and claude both report a change: draw one divider, and none for the mode a process starts in.
      // Several changes in a row (Shift+Tab cycling) keep one divider; back where it started, none.
      if ((s.mode ?? "default") === e.mode || items.length === 0) return { ...s, mode: e.mode }
      if (last?.kind === "mode") return { ...s, mode: e.mode, items: e.mode === last.from ? items.slice(0, -1) : replaceLast({ ...last, mode: e.mode }) }
      return { ...s, mode: e.mode, items: [...items, { kind: "mode", mode: e.mode, from: s.mode ?? "default" }] }
    }
    case "quota_warn": return { ...s, items: [...items, { kind: "warn", profile: e.profile, pct: e.pct, noTarget: e.noTarget }] }
    case "quota": return { ...s, quota: { fiveHour: e.fiveHour, sevenDay: e.sevenDay } }
    case "status": return { ...s, busy: e.busy }
    case "exit":
      return e.code ? { ...s, busy: false, items: [...items, { kind: "end", interrupted: false, error: e.stderr || `claude exited with code ${e.code}` }] } : { ...s, busy: false }
  }
}

// One store per chat, read with useSyncExternalStore: a streaming pane does not re-render the others.
export class ChatStore {
  private state: PaneState = EMPTY
  private subs = new Set<() => void>()
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  get = () => this.state
  private set(s: PaneState) { if (s !== this.state) { this.state = s; this.subs.forEach((f) => f()) } }
  apply(e: ChatEvent) { this.set(reduce(this.state, e, Date.now())) }
  reset(events: ChatEvent[], busy: boolean) { this.set({ ...events.reduce((s, e) => reduce(s, e), EMPTY), busy }) }
}

const stores = new Map<string, ChatStore>()
export function storeOf(id: string): ChatStore {
  let s = stores.get(id)
  if (!s) stores.set(id, (s = new ChatStore()))
  return s
}
