import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { connectEvents } from "@/chat/events"
import { NewChat } from "@/chat/NewChat"
import { Pane } from "@/chat/Pane"
import type { AppState, ChatInfo } from "@/chat/types"

const OPEN_KEY = "ccx-open-chat"
const remember = (id: string | null) => { try { if (id) localStorage.setItem(OPEN_KEY, id); else localStorage.removeItem(OPEN_KEY) } catch { /* ignore */ } }
const recall = () => { try { return localStorage.getItem(OPEN_KEY) } catch { return null } }

// L1: one pane. Split panes and the sidebar come in L2.
export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(true)
  const [openId, setOpenId] = useState<string | null>(recall)

  const load = useCallback(() => api<AppState>("/api/state").then(setState, (e) => setError(String(e.message ?? e))), [])
  useEffect(() => { load(); return connectEvents(setOnline) }, [load])

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>
  if (!state) return <p className="p-6 text-sm text-muted-foreground">Đang tải…</p>
  const chat = state.chats.find((c) => c.id === openId)
  const open = (c: ChatInfo | null) => { setOpenId(c?.id ?? null); remember(c?.id ?? null) }

  return (
    <div className="flex h-svh flex-col">
      <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
        <span className="font-heading font-medium">ccx chat</span>
        {!online && <span className="text-xs text-destructive">mất kết nối server</span>}
        {chat && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => open(null)}>Chat mới</Button>}
      </div>
      <div className="min-h-0 flex-1">
        {chat ? <Pane chat={chat} /> : <NewChat state={state} onCreated={(c) => { setState({ ...state, chats: [...state.chats, c] }); open(c) }} />}
      </div>
    </div>
  )
}

export default App
