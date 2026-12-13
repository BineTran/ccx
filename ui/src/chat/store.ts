import type { ChatEvent } from "./types"

// What one pane draws. Rebuilt from events, so a snapshot after reload gives the same picture.
export type Item =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; thinking: string }
  | { kind: "tool"; id: string; name: string; input: unknown; result?: string; isError?: boolean }
  | { kind: "permission"; requestId: string; tool: string; input: unknown; description?: string; answer?: boolean }
  | { kind: "notice"; text: string }
  | { kind: "end"; interrupted: boolean; error?: string }
  | { kind: "switch"; from: string; to: string; pct: number }
  | { kind: "warn"; profile: string; pct: number; noTarget?: boolean }

export interface PaneState {
  items: Item[]
  busy: boolean
  sessionId?: string
  model?: string
  quota?: { fiveHour?: number; sevenDay?: number }
}

const EMPTY: PaneState = { items: [], busy: false }

export function reduce(s: PaneState, e: ChatEvent): PaneState {
  const items = s.items
  const last = items.at(-1)
  const replaceLast = (it: Item) => [...items.slice(0, -1), it]
  switch (e.type) {
    case "init": return { ...s, sessionId: e.sessionId, model: e.model ?? s.model }
    case "user": return { ...s, items: [...items, { kind: "user", text: e.text }] }
    case "text":
    case "thinking": {
      const key = e.type === "text" ? "text" : "thinking"
      if (last?.kind === "assistant") return { ...s, items: replaceLast({ ...last, [key]: last[key] + e.text }) }
      return { ...s, items: [...items, { kind: "assistant", text: "", thinking: "", [key]: e.text }] }
    }
    case "tool_use": return { ...s, items: [...items, { kind: "tool", id: e.id, name: e.name, input: e.input }] }
    case "tool_result":
      return { ...s, items: items.map((it) => (it.kind === "tool" && it.id === e.id ? { ...it, result: e.content, isError: e.isError } : it)) }
    case "permission":
      return { ...s, items: [...items, { kind: "permission", requestId: e.requestId, tool: e.tool, input: e.input, description: e.description }] }
    case "permission_answered":
      return { ...s, items: items.map((it) => (it.kind === "permission" && it.requestId === e.requestId ? { ...it, answer: e.allow } : it)) }
    case "notice": return { ...s, items: [...items, { kind: "notice", text: e.text }] }
    case "result":
      return e.interrupted || e.error ? { ...s, items: [...items, { kind: "end", interrupted: e.interrupted, error: e.error }] } : s
    case "switch": return { ...s, quota: undefined, items: [...items, { kind: "switch", from: e.from, to: e.to, pct: e.pct }] }
    case "quota_warn": return { ...s, items: [...items, { kind: "warn", profile: e.profile, pct: e.pct, noTarget: e.noTarget }] }
    case "quota": return { ...s, quota: { fiveHour: e.fiveHour, sevenDay: e.sevenDay } }
    case "status": return { ...s, busy: e.busy }
    case "exit":
      return e.code ? { ...s, busy: false, items: [...items, { kind: "end", interrupted: false, error: e.stderr || `claude thoát với mã ${e.code}` }] } : { ...s, busy: false }
  }
}

// One store per chat, read with useSyncExternalStore: a streaming pane does not re-render the others.
export class ChatStore {
  private state: PaneState = EMPTY
  private subs = new Set<() => void>()
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  get = () => this.state
  private set(s: PaneState) { if (s !== this.state) { this.state = s; this.subs.forEach((f) => f()) } }
  apply(e: ChatEvent) { this.set(reduce(this.state, e)) }
  reset(events: ChatEvent[], busy: boolean) { this.set({ ...events.reduce(reduce, EMPTY), busy }) }
}

const stores = new Map<string, ChatStore>()
export function storeOf(id: string): ChatStore {
  let s = stores.get(id)
  if (!s) stores.set(id, (s = new ChatStore()))
  return s
}
