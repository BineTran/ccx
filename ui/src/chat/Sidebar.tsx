import { useState, useSyncExternalStore } from "react"
import { I } from "./icons"
import { ago } from "./NewChat"
import { useOverlay, type MenuRow } from "./overlay"
import { read, useProfileLabel, write } from "./prefs"
import { STATUS, statusOf, type Status } from "./status"
import { storeOf } from "./store"
import type { AppState, ChatInfo } from "./types"

// Sidebar of prototype v6: header with count + "Chat mới", search, profile / folder / status filters
// (kept in localStorage), chats grouped by folder, two-line items; right click on a closed chat opens it.
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
const FILTER_KEY = "ccx-side-filter"
type Filter = { q: string; prof: string; folder: string; st: string }
const F0: Filter = { q: "", prof: "all", folder: "all", st: "all" }
const stGroup = (s: Status) => (s === "thinking" || s === "tool" || s === "streaming" ? "running" : s === "waiting" ? "waiting" : s === "done" ? "done" : "idle")
const statusOfChat = (id: string) => statusOf(storeOf(id).get())
export type Where = "here" | "h" | "v"

interface Props {
  state: AppState
  openIds: Set<string>
  focusChat?: string
  quota: Record<string, number | undefined>
  onPick: (c: ChatInfo, where: Where) => void
  onNew: () => void
  onClose: () => void // mobile: hide the sidebar
  paneMenu: (chatId: string) => MenuRow[]
}

function Item({ c, open, cur, onClick, onMenu }: { c: ChatInfo; open: boolean; cur: boolean; onClick: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const label = useProfileLabel()
  const st = storeOf(c.id)
  const status = useSyncExternalStore(st.subscribe, () => statusOf(st.get()))
  const [cls, txt] = STATUS[status]
  return (
    <button type="button" className={`si${cur ? " cur" : ""}`} data-testid="chat-item" onClick={onClick} onContextMenu={onMenu}>
      <span className="r1"><span className={`dot ${cls}`} /><span className="t">{c.title || "Chưa đặt tên"}</span><span className="w">{open ? txt : ago(c.updatedAt)}</span></span>
      <span className="r2" data-testid="chat-profile">{label(c.profile)} · {c.pinned ? "ghim" : "tự động"}{open ? " · đang mở" : ""}</span>
    </button>
  )
}

export function Sidebar({ state, openIds, focusChat, quota, onPick, onNew, onClose, paneMenu }: Props) {
  const label = useProfileLabel()
  const { menu } = useOverlay()
  const [f, setF] = useState<Filter>(() => ({ ...read(FILTER_KEY, F0), q: "" }))
  const set = (p: Partial<Filter>) => setF((o) => { const n = { ...o, ...p }; write(FILTER_KEY, { ...n, q: "" }); return n })
  const q = f.q.trim().toLowerCase()
  const list = state.chats
    .filter((c) => (!q || c.title.toLowerCase().includes(q) || c.folder.toLowerCase().includes(q))
      && (f.prof === "all" || c.profile === f.prof) && (f.folder === "all" || c.folder === f.folder)
      && (f.st === "all" || stGroup(statusOfChat(c.id)) === f.st))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const groups = new Map<string, ChatInfo[]>()
  for (const c of list) groups.set(c.folder, [...(groups.get(c.folder) ?? []), c])
  const folders = [...new Set(state.chats.map((c) => c.folder))].sort()
  const filtered = !!q || f.prof !== "all" || f.folder !== "all" || f.st !== "all"
  const arch = (c: ChatInfo): MenuRow[] => [
    { label: "Mở ở pane đang chọn", icon: I.chat, testid: "open-here", onSelect: () => onPick(c, "here") },
    { label: "Mở trong split phải", icon: I.splitR, testid: "open-right", onSelect: () => onPick(c, "h") },
    { label: "Mở trong split xuống", icon: I.splitD, testid: "open-down", onSelect: () => onPick(c, "v") },
  ]

  return (
    <div data-testid="sidebar" className="contents">
      <div className="sh">
        <b>Chat <span>{state.chats.length}</span></b>
        <button type="button" className="btn sm primary" data-testid="new-chat-btn" onClick={onNew}>{I.plus}Chat mới</button>
        <button type="button" className="ibtn side-x" aria-label="Đóng danh sách" onClick={onClose}>{I.x}</button>
      </div>
      <label className="search">{I.search}<input data-testid="search" value={f.q} placeholder="Tìm chat" autoComplete="off" onChange={(e) => set({ q: e.target.value })} /></label>
      <select className={`fsel${f.prof !== "all" ? " on" : ""}`} data-testid="filter-profile" aria-label="Lọc theo profile" value={f.prof} onChange={(e) => set({ prof: e.target.value })}>
        <option value="all">Mọi profile</option>
        {state.profiles.map((p) => <option key={p.name} value={p.name}>{label(p.name)}{quota[p.name] !== undefined ? ` · ${Math.round(quota[p.name]!)}%` : ""}</option>)}
      </select>
      <div className="frow">
        <select className={`fsel${f.folder !== "all" ? " on" : ""}`} data-testid="filter-folder" aria-label="Lọc theo thư mục" value={f.folder} onChange={(e) => set({ folder: e.target.value })}>
          <option value="all">Mọi thư mục</option>
          {folders.map((x) => <option key={x} value={x} title={x}>{base(x)}</option>)}
        </select>
        <select className={`fsel${f.st !== "all" ? " on" : ""}`} data-testid="filter-status" aria-label="Lọc theo trạng thái" value={f.st} onChange={(e) => set({ st: e.target.value })}>
          <option value="all">Mọi trạng thái</option><option value="running">Đang chạy</option><option value="waiting">Chờ duyệt</option>
          <option value="done">Xong</option><option value="idle">Rảnh / đã dừng</option>
        </select>
      </div>
      <div className="slist">
        {!list.length && <div className="sempty">{state.chats.length ? "Không có chat khớp bộ lọc." : "Chưa có chat nào."}
          {filtered && <button type="button" className="btn sm" data-testid="filter-clear" onClick={() => set(F0)}>Xoá bộ lọc</button>}</div>}
        {[...groups].map(([folder, g]) => (
          <div key={folder}>
            <div className="grp" title={folder}>{I.folder}{base(folder)}<span className="n">{g.length}</span></div>
            {g.map((c) => {
              const open = openIds.has(c.id)
              return <Item key={c.id} c={c} open={open} cur={c.id === focusChat} onClick={() => onPick(c, "here")}
                onMenu={(e) => { e.preventDefault(); menu(open ? paneMenu(c.id) : arch(c), e.clientX, e.clientY) }} />
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
