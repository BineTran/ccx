import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { I } from "./icons"
import { ago } from "./NewChat"
import { useOverlay, type MenuRow } from "./overlay"
import { accountView, type Quota } from "./account"
import { read, write } from "./prefs"
import { STATUS, statusOf, type Status } from "./status"
import { storeOf } from "./store"
import type { AppState, ChatInfo } from "./types"

// Sidebar (Studio redesign card): header with count + "New chat", search (⌘K), filter chips that open menus
// (kept in localStorage), chats grouped by folder, two-line items (account pill, git branch); right click on a closed chat opens it.
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
const FILTER_KEY = "ccx-side-filter"
type Filter = { q: string; prof: string; folder: string; st: string }
const F0: Filter = { q: "", prof: "all", folder: "all", st: "all" }
const stGroup = (s: Status) => (s === "thinking" || s === "tool" || s === "streaming" ? "running" : s === "waiting" ? "waiting" : s === "done" ? "done" : "idle")
const ST_LABEL: Record<string, string> = { running: "Running", waiting: "Waiting for you", done: "Done", idle: "Idle / stopped" }
const statusOfChat = (id: string) => statusOf(storeOf(id).get())
export type Where = "here" | "h" | "v"

interface Props {
  state: AppState
  openIds: Set<string>
  focusChat?: string
  quota: Quota
  switchAt: number
  onPick: (c: ChatInfo, where: Where) => void
  onNew: () => void
  onClose: () => void // mobile: hide the sidebar
  paneMenu: (chatId: string) => MenuRow[]
}

function Item({ c, open, cur, quota, switchAt, onClick, onMenu }: { c: ChatInfo; open: boolean; cur: boolean; quota: Quota; switchAt: number; onClick: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const st = storeOf(c.id)
  const status = useSyncExternalStore(st.subscribe, () => statusOf(st.get()))
  const [cls, txt] = STATUS[status]
  const v = accountView(c.pinned, st.get().profile ?? c.profile, quota, switchAt)
  return (
    <button type="button" className={`si${cur ? " cur" : ""}`} data-testid="chat-item" onClick={onClick} onContextMenu={onMenu}>
      <span className={`dot ${cls || (!c.sessionId ? "new" : "")}`} />
      <span className="sb">
        <span className="r1"><span className="t">{c.title || "Untitled"}</span><span className="w">{open ? txt : ago(c.updatedAt)}</span></span>
        <span className="r2">
          <span className={`sidebar-profile-pill p-${v.tone}`} data-testid="chat-profile" title={`${v.mode}${v.pct !== undefined ? ` · ${v.pct}% of 5h quota` : ""}`}>{v.mark} {v.name}</span>
          {c.branch && <span className="branch-tag" data-testid="chat-branch" title={c.branch}>{I.branch}{c.branch}</span>}
          {c.pinned ? <span className="pin-badge">★ pinned</span> : !c.sessionId && <span className="nosess">• no session</span>}
        </span>
      </span>
    </button>
  )
}

export function Sidebar({ state, openIds, focusChat, quota, switchAt, onPick, onNew, onClose, paneMenu }: Props) {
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
    { label: "Open in focused pane", icon: I.chat, testid: "open-here", onSelect: () => onPick(c, "here") },
    { label: "Open in split right", icon: I.splitR, testid: "open-right", onSelect: () => onPick(c, "h") },
    { label: "Open in split down", icon: I.splitD, testid: "open-down", onSelect: () => onPick(c, "v") },
  ]

  return (
    <div data-testid="sidebar" className="contents">
      <div className="sh">
        <span className="sidebar-title">Chats <span className="count-badge">{state.chats.length}</span></span>
        <button type="button" className="new-chat-btn" data-testid="new-chat-btn" onClick={onNew}>{I.plus}New chat</button>
        <button type="button" className="icon-btn side-x" aria-label="Close chat list" onClick={onClose}>{I.x}</button>
      </div>
      <label className="search">{I.search}<input ref={searchRef} data-testid="search" value={f.q} placeholder="Search chats..." autoComplete="off" onChange={(e) => set({ q: e.target.value })} /><span className="kbd">⌘K</span></label>
      <div className="filter-chips">
        <button type="button" className={`filter-chip${f.prof !== "all" || f.folder !== "all" || f.st !== "all" ? "" : " selected"}`} data-testid="filter-clear-chip" onClick={() => set({ ...F0, q: f.q })}>All</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.prof !== "all" ? " selected" : ""}`} data-testid="filter-profile" aria-haspopup="menu"
          onClick={(e) => chipMenu(e, "prof", "All profiles", state.profiles.map((p) => [p.name, `${p.name}${quota[p.name] !== undefined ? ` · ${Math.round(quota[p.name]!)}%` : ""}`]))}>
          <span>{f.prof === "all" ? "Profile" : f.prof}</span>{I.chevD}</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.folder !== "all" ? " selected" : ""}`} data-testid="filter-folder" aria-haspopup="menu" title={f.folder !== "all" ? f.folder : undefined}
          onClick={(e) => chipMenu(e, "folder", "All folders", folders.map((x) => [x, base(x)]))}>
          <span>{f.folder === "all" ? "Folder" : base(f.folder)}</span>{I.chevD}</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.st !== "all" ? " selected" : ""}`} data-testid="filter-status" aria-haspopup="menu"
          onClick={(e) => chipMenu(e, "st", "All statuses", Object.entries(ST_LABEL))}>
          <span>{f.st === "all" ? "Status" : ST_LABEL[f.st]}</span>{I.chevD}</button>
      </div>
      <div className="slist">
        {!list.length && <div className="sempty">{state.chats.length ? "No chats match the filters." : "No chats yet."}
          {filtered && <button type="button" className="btn sm" data-testid="filter-clear" onClick={() => set(F0)}>Clear filters</button>}</div>}
        {[...groups].map(([folder, g]) => (
          <div key={folder}>
            <div className="grp folder-header" title={folder}><span className="folder-name">{I.folder}{base(folder)}</span><span className="n">{g.length}</span></div>
            {g.map((c) => {
              const open = openIds.has(c.id)
              return <Item key={c.id} c={c} open={open} cur={c.id === focusChat} quota={quota} switchAt={switchAt} onClick={() => onPick(c, "here")}
                onMenu={(e) => { e.preventDefault(); menu(open ? paneMenu(c.id) : arch(c), e.clientX, e.clientY) }} />
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
