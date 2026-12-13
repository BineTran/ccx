import { useMemo, useState, useSyncExternalStore } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { useProfileLabel } from "./prefs"
import { storeOf } from "./store"
import type { AppState, ChatInfo } from "./types"

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")
const sel = "h-7 w-full rounded-md border bg-background px-2 text-xs"

function Busy({ id }: { id: string }) {
  const st = storeOf(id)
  const busy = useSyncExternalStore(st.subscribe, () => st.get().busy)
  return <span className={cn("size-1.5 shrink-0 rounded-full", busy ? "animate-pulse bg-amber-500" : "bg-transparent")} />
}

export function Sidebar({ state, openIds, onPick }: { state: AppState; openIds: Set<string>; onPick: (c: ChatInfo) => void }) {
  const label = useProfileLabel()
  const [q, setQ] = useState("")
  const [prof, setProf] = useState("")
  const [folder, setFolder] = useState("")
  const [status, setStatus] = useState("")
  const count = (f: (c: ChatInfo) => boolean) => state.chats.filter(f).length

  const groups = useMemo(() => {
    const list = state.chats
      .filter((c) => !q || c.title.toLowerCase().includes(q.toLowerCase()) || c.folder.toLowerCase().includes(q.toLowerCase()))
      .filter((c) => !prof || c.profile === prof)
      .filter((c) => !folder || c.folder === folder)
      .filter((c) => !status || (status === "open" ? openIds.has(c.id) : status === "busy" ? storeOf(c.id).get().busy : !openIds.has(c.id)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const m = new Map<string, ChatInfo[]>()
    for (const c of list) m.set(c.folder, [...(m.get(c.folder) ?? []), c])
    return [...m]
  }, [state.chats, q, prof, folder, status, openIds])
  const folders = [...new Set(state.chats.map((c) => c.folder))].sort()

  return (
    <aside data-testid="sidebar" className="flex h-full min-h-0 flex-col gap-2 border-r bg-sidebar p-2 text-sm">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm chat…" className="h-7 text-xs" />
      <label className="sr-only" htmlFor="fp">Lọc theo profile</label>
      <select id="fp" data-testid="filter-profile" className={sel} value={prof} onChange={(e) => setProf(e.target.value)}>
        <option value="">Profile: tất cả ({state.chats.length})</option>
        {state.profiles.map((p) => <option key={p.name} value={p.name}>Profile: {label(p.name)} ({count((c) => c.profile === p.name)})</option>)}
      </select>
      <select data-testid="filter-folder" className={sel} value={folder} onChange={(e) => setFolder(e.target.value)}>
        <option value="">Thư mục: tất cả</option>
        {folders.map((f) => <option key={f} value={f}>{short(f)} ({count((c) => c.folder === f)})</option>)}
      </select>
      <select data-testid="filter-status" className={sel} value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">Trạng thái: tất cả</option>
        <option value="open">Đang mở</option>
        <option value="busy">Đang chạy</option>
        <option value="closed">Đã đóng</option>
      </select>
      <nav className="-mx-1 min-h-0 flex-1 overflow-y-auto">
        {groups.length === 0 && <p className="px-2 py-4 text-xs text-muted-foreground">Không có chat nào khớp.</p>}
        {groups.map(([f, list]) => (
          <div key={f} className="mb-2">
            <div className="truncate px-2 py-1 font-mono text-[11px] text-muted-foreground" title={f}>{short(f)}</div>
            {list.map((c) => (
              <button key={c.id} type="button" data-testid="chat-item" onClick={() => onPick(c)}
                className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-sidebar-accent", openIds.has(c.id) && "bg-sidebar-accent font-medium")}>
                <Busy id={c.id} />
                <span className="min-w-0 flex-1 truncate">{c.title || "(chưa có tin nhắn)"}</span>
                <span className="shrink-0 text-[10px] text-muted-foreground" data-testid="chat-profile">{label(c.profile)}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
    </aside>
  )
}
