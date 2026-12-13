import { TOKEN } from "@/lib/api"
import { storeOf } from "./store"
import type { ChatEvent } from "./types"

// One EventSource for the whole app. EventSource cannot set headers, so the token goes in the query.
// On reconnect the server sends a snapshot per chat, which replaces that pane's state.
export function connectEvents(onStatus: (ok: boolean) => void, onTurn?: () => void): () => void {
  const es = new EventSource(`/api/events?t=${encodeURIComponent(TOKEN)}`)
  es.onopen = () => onStatus(true)
  es.onerror = () => onStatus(false)
  es.onmessage = (m) => {
    const f = JSON.parse(m.data) as { chatId: string; ev?: ChatEvent; snapshot?: ChatEvent[]; busy?: boolean }
    if (f.snapshot) storeOf(f.chatId).reset(f.snapshot, !!f.busy)
    else if (f.ev) { storeOf(f.chatId).apply(f.ev); if (f.ev.type === "status" || f.ev.type === "switch") onTurn?.() }
  }
  return () => es.close()
}
