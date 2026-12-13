import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { post } from "@/lib/api"
import { storeOf } from "./store"
import { drafts, useProfileLabel } from "./prefs"
import { Message } from "./Message"
import type { ChatInfo } from "./types"

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")

export function Pane({ chat, extra }: { chat: ChatInfo; extra?: React.ReactNode }) {
  const label = useProfileLabel()
  const store = storeOf(chat.id)
  const s = useSyncExternalStore(store.subscribe, store.get)
  const [draft, setDraft] = useState("")
  useEffect(() => { drafts.set(chat.id, draft) }, [chat.id, draft])
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [s.items])

  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e) => setError(String(e.message ?? e)))
  const send = () => {
    const text = draft.trim()
    if (!text || s.busy) return
    setDraft("")
    stick.current = true
    run(post(`/api/chats/${chat.id}/messages`, { text }))
  }
  const stop = () => run(post(`/api/chats/${chat.id}/interrupt`))
  const answer = (requestId: string, allow: boolean) => run(post(`/api/chats/${chat.id}/permission`, { requestId, allow }))

  return (
    <section data-testid="pane" className="flex h-full min-h-0 flex-col" onKeyDown={(e) => { if (e.key === "Escape" && s.busy) { e.preventDefault(); stop() } }}>
      <header className="flex items-center gap-2 border-b px-4 py-2 text-xs">
        <span className="min-w-0 truncate font-mono" title={chat.folder}>{short(chat.folder)}</span>
        <Badge variant="secondary" data-testid="profile-chip" title={chat.pinned ? "Ghim profile: không tự chuyển" : "Tự động: chuyển account khi quota chạm ngưỡng"}>{label(chat.profile)}{chat.pinned ? "" : " · tự động"}</Badge>
        {s.model && <span className="shrink-0 whitespace-nowrap text-muted-foreground">{s.model}</span>}
        <span className="ml-auto flex items-center gap-1.5 text-muted-foreground" data-testid="status">
          <span className={`size-2 rounded-full ${s.busy ? "animate-pulse bg-warn" : "bg-ok"}`} />
          {s.busy ? "đang chạy" : "rảnh"}
        </span>
        {extra}
        {s.quota?.fiveHour !== undefined && <span className="shrink-0 whitespace-nowrap text-muted-foreground" title="Quota 5 giờ của account này">5h {Math.round(s.quota.fiveHour * 100)}%</span>}
      </header>
      <div ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}
        className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-4">
          {s.items.length === 0 && <p className="text-sm text-muted-foreground">Gõ tin nhắn để bắt đầu. Claude chạy trong {short(chat.folder)} với profile {label(chat.profile)}.</p>}
          {s.items.map((it, i) => <Message key={i} it={it} onAnswer={answer} pinned={chat.pinned} onUnpin={() => run(post(`/api/chats/${chat.id}/unpin`))} />)}
        </div>
      </div>
      <footer className="border-t p-3">
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <Textarea data-testid="composer" value={draft} rows={2} placeholder="Nhắn Claude… (Enter gửi, Shift+Enter xuống dòng, Esc dừng)"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }}
            className="max-h-48 min-h-10 resize-none" />
          {s.busy
            ? <Button data-testid="stop" variant="outline" onClick={stop}>Dừng</Button>
            : <Button data-testid="send" onClick={send} disabled={!draft.trim()}>Gửi</Button>}
        </div>
        {error && <p className="mx-auto mt-1 max-w-3xl text-xs text-destructive">{error}</p>}
      </footer>
    </section>
  )
}
