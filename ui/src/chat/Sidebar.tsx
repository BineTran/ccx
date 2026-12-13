import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { I } from "./icons"
import { ago } from "./NewChat"
import { useOverlay, type MenuRow } from "./overlay"
import { read, useProfileLabel, write } from "./prefs"
import { STATUS, statusOf, type Status } from "./status"
import { storeOf } from "./store"
import type { AppState, ChatInfo } from "./types"

// Sidebar (Studio redesign card): header with count + "Chat mới", search (⌘K), filter chips that open menus
// (kept in localStorage), chats grouped by folder, two-line items with git branch; right click on a closed chat opens it.
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
const FILTER_KEY = "ccx-side-filter"
type Filter = { q: string; prof: string; folder: string; st: string }
const F0: Filter = { q: "", prof: "all", folder: "all", st: "all" }
const stGroup = (s: Status) => (s === "thinking" || s === "tool" || s === "streaming" ? "running" : s === "waiting" ? "waiting" : s === "done" ? "done" : "idle")
const ST_LABEL: Record<string, string> = { running: "Đang chạy", waiting: "Chờ duyệt", done: "Xong", idle: "Rảnh / đã dừng" }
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
      <span className={`dot ${cls}`} />
      <span className="sb">
        <span className="r1"><span className="t">{c.title || "Chưa đặt tên"}</span><span className="w">{open ? txt : ago(c.updatedAt)}</span></span>
        <span className="r2">
          {c.branch && <span className="branch-tag" data-testid="chat-branch" title={c.branch}>{I.branch}{c.branch}</span>}
          <span data-testid="chat-profile">{label(c.profile)}{c.pinned ? "" : " · tự động"}{open ? " · đang mở" : ""}</span>
          {c.pinned && <span className="pin-badge">★ ghim</span>}
        </span>
      </span>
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
  const searchRef = useRef<HTMLInputElement>(null)
  // ⌘K focuses the search box.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); searchRef.current?.focus() } }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [])
  // A chip opens a menu: "all" row, then one checked row per value.
  const chipMenu = (e: React.MouseEvent, key: "prof" | "folder" | "st", all: string, rows: [string, string][]) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    menu([
      { label: all, checked: f[key] === "all", testid: `${key}-opt-all`, onSelect: () => set({ [key]: "all" }) },
      "-",
      ...rows.map(([v, l]): MenuRow => ({ label: l, checked: f[key] === v, testid: `${key}-opt`, onSelect: () => set({ [key]: v }) })),
    ], r.left, r.bottom + 4)
  }
  const filtered = !!q || f.prof !== "all" || f.folder !== "all" || f.st !== "all"
  const arch = (c: ChatInfo): MenuRow[] => [
    { label: "Mở ở pane đang chọn", icon: I.chat, testid: "open-here", onSelect: () => onPick(c, "here") },
    { label: "Mở trong split phải", icon: I.splitR, testid: "open-right", onSelect: () => onPick(c, "h") },
    { label: "Mở trong split xuống", icon: I.splitD, testid: "open-down", onSelect: () => onPick(c, "v") },
  ]

  return (
    <div data-testid="sidebar" className="contents">
      <div className="sh">
        <span className="sidebar-title">Chat <span className="count-badge">{state.chats.length}</span></span>
        <button type="button" className="new-chat-btn" data-testid="new-chat-btn" onClick={onNew}>{I.plus}Chat mới</button>
        <button type="button" className="icon-btn side-x" aria-label="Đóng danh sách" onClick={onClose}>{I.x}</button>
      </div>
      <label className="search">{I.search}<input ref={searchRef} data-testid="search" value={f.q} placeholder="Tìm chat…" autoComplete="off" onChange={(e) => set({ q: e.target.value })} /><span className="kbd">⌘K</span></label>
      <div className="filter-chips">
        <button type="button" className={`filter-chip${f.prof !== "all" || f.folder !== "all" || f.st !== "all" ? "" : " selected"}`} data-testid="filter-clear-chip" onClick={() => set({ ...F0, q: f.q })}>Tất cả</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.prof !== "all" ? " selected" : ""}`} data-testid="filter-profile" aria-haspopup="menu"
          onClick={(e) => chipMenu(e, "prof", "Mọi profile", state.profiles.map((p) => [p.name, `${label(p.name)}${quota[p.name] !== undefined ? ` · ${Math.round(quota[p.name]!)}%` : ""}`]))}>
          <span>{f.prof === "all" ? "Profile" : label(f.prof)}</span>{I.chevD}</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.folder !== "all" ? " selected" : ""}`} data-testid="filter-folder" aria-haspopup="menu" title={f.folder !== "all" ? f.folder : undefined}
          onClick={(e) => chipMenu(e, "folder", "Mọi thư mục", folders.map((x) => [x, base(x)]))}>
          <span>{f.folder === "all" ? "Thư mục" : base(f.folder)}</span>{I.chevD}</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.st !== "all" ? " selected" : ""}`} data-testid="filter-status" aria-haspopup="menu"
          onClick={(e) => chipMenu(e, "st", "Mọi trạng thái", Object.entries(ST_LABEL))}>
          <span>{f.st === "all" ? "Trạng thái" : ST_LABEL[f.st]}</span>{I.chevD}</button>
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
