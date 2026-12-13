import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { I } from "./icons"
import { ago } from "./NewChat"
import { useOverlay, type MenuRow } from "./overlay"
import { accountView, predictAuto, type Quota } from "./account"
import { read, useAccountsShown, write } from "./prefs"
import { STATUS, statusOf, type Status } from "./status"
import { storeOf } from "./store"
import type { AppState, ChatInfo, CliSession } from "./types"

// Sidebar (Studio redesign card): header with count + "New chat", search (⌘K), filter chips that open menus
// (kept in localStorage), chats grouped by folder, two-line items (account pill, git branch); right click on a closed chat opens it.
// Claude Code sessions started outside ccx (terminal, IDE) are listed too, marked "cli"; opening one imports it.
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
const FILTER_KEY = "ccx-side-filter"
const COLLAPSE_KEY = "ccx-side-collapsed" // folders whose chats are hidden
type Filter = { q: string; prof: string; folder: string; st: string; src: string }
const F0: Filter = { q: "", prof: "all", folder: "all", st: "all", src: "all" }
const SRC_LABEL: Record<string, string> = { ccx: "ccx chats", cli: "Claude Code sessions" }
type Row = { kind: "chat"; c: ChatInfo; at: string } | { kind: "cli"; s: CliSession; at: string }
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
  sessions: CliSession[]
  onPick: (c: ChatInfo, where: Where) => void
  onPickSession: (s: CliSession, where: Where) => void
  onNew: () => void
  onClose: () => void // mobile: hide the sidebar
  paneMenu: (chatId: string) => MenuRow[]
}

function Item({ c, open, cur, quota, switchAt, onClick, onMenu }: { c: ChatInfo; open: boolean; cur: boolean; quota: Quota; switchAt: number; onClick: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const st = storeOf(c.id)
  const status = useSyncExternalStore(st.subscribe, () => statusOf(st.get()))
  const [cls, txt] = STATUS[status]
  const v = accountView(c.pinned, st.get().profile ?? c.profile, quota, switchAt)
  const shown = useAccountsShown()
  return (
    <button type="button" className={`si${cur ? " cur" : ""}`} data-testid="chat-item" onClick={onClick} onContextMenu={onMenu}>
      <span className={`dot ${cls || (!c.sessionId ? "new" : "")}`} />
      <span className="sb">
        <span className="r1"><span className="t">{c.title || "Untitled"}</span><span className="w">{open ? txt : ago(c.updatedAt)}</span></span>
        <span className="r2">
          {shown && <span className={`sidebar-profile-pill p-${v.tone}`} data-testid="chat-profile" title={`${v.mode}${v.pct !== undefined ? ` · ${v.pct}% of 5h quota` : ""}`}>{v.mark} {v.name}</span>}
          {c.branch && <span className="branch-tag" data-testid="chat-branch" title={c.branch}>{I.branch}<span className="bt">{c.branch}</span></span>}
          {c.pinned ? <span className="pin-badge">★ pinned</span> : !c.sessionId && <span className="nosess">• no session</span>}
        </span>
      </span>
    </button>
  )
}

// Profile pill: the account that ran the session; older transcripts do not say, so show where Auto would start it (dashed).
function CliItem({ s, autoTo, quota, switchAt, onClick, onMenu }: { s: CliSession; autoTo: string; quota: Quota; switchAt: number; onClick: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const guess = !s.profile
  const v = accountView(false, s.profile ?? autoTo, quota, switchAt)
  const shown = useAccountsShown()
  return (
    <button type="button" className="si" data-testid="cli-item" title={`Claude Code session ${s.sessionId}: opening it brings it into ccx chat (same session, --resume)`} onClick={onClick} onContextMenu={onMenu}>
      <span className="dot new" />
      <span className="sb">
        <span className="r1"><span className="t">{s.title}</span><span className="w">{ago(s.updatedAt)}</span></span>
        <span className="r2">
          {shown && <span className={`sidebar-profile-pill p-${v.tone}${guess ? " guess" : ""}`} data-testid="chat-profile"
            title={`${guess ? `Account unknown (older transcript): Auto would open it on ${v.name}` : `Ran on ${v.name}`}${v.pct !== undefined ? ` · ${v.pct}% of 5h quota` : ""}`}>{v.mark} {v.name}</span>}
          <span className="sidebar-profile-pill p-cli" data-testid="cli-tag" title="Started outside ccx chat (terminal, IDE, desktop)">cli</span>
          {s.branch && <span className="branch-tag" title={s.branch}>{I.branch}<span className="bt">{s.branch}</span></span>}
          {s.active && <span className="nosess" data-testid="cli-active" title="Written in the last 2 minutes: it may still be open in a terminal">• active in terminal</span>}
        </span>
      </span>
    </button>
  )
}

export function Sidebar({ state, openIds, focusChat, quota, switchAt, sessions, onPick, onPickSession, onNew, onClose, paneMenu }: Props) {
  const { menu } = useOverlay()
  const [f0, setF] = useState<Filter>(() => ({ ...F0, ...read(FILTER_KEY, F0), q: "" }))
  const shown = useAccountsShown()
  const f = shown ? f0 : { ...f0, prof: "all" } // accounts hidden: no profile filter (its chip is gone too)
  const set = (p: Partial<Filter>) => setF((o) => { const n = { ...o, ...p }; write(FILTER_KEY, { ...n, q: "" }); return n })
  const q = f.q.trim().toLowerCase()
  const autoTo = predictAuto(state.profiles.map((p) => p.name), quota, switchAt, state.defaultProfile)
  const textOk = (title: string, folder: string) => !q || title.toLowerCase().includes(q) || folder.toLowerCase().includes(q)
  const chatRows: Row[] = f.src === "cli" ? [] : state.chats
    .filter((c) => textOk(c.title, c.folder)
      && (f.prof === "all" || c.profile === f.prof) && (f.folder === "all" || c.folder === f.folder)
      && (f.st === "all" || stGroup(statusOfChat(c.id)) === f.st))
    .map((c) => ({ kind: "chat", c, at: c.updatedAt }))
  // Outside sessions have no profile and no status: those filters hide them.
  const cliRows: Row[] = f.src === "ccx" || f.prof !== "all" || f.st !== "all" ? [] : sessions
    .filter((s) => textOk(s.title, s.folder) && (f.folder === "all" || s.folder === f.folder))
    .map((s) => ({ kind: "cli", s, at: s.updatedAt }))
  const list = [...chatRows, ...cliRows].sort((a, b) => b.at.localeCompare(a.at))
  const groups = new Map<string, Row[]>()
  for (const r of list) { const k = r.kind === "chat" ? r.c.folder : r.s.folder; groups.set(k, [...(groups.get(k) ?? []), r]) }
  const folders = [...new Set([...state.chats.map((c) => c.folder), ...sessions.map((s) => s.folder)])].sort()
  const searchRef = useRef<HTMLInputElement>(null)
  // Folder groups collapse on header click (kept in localStorage); a search shows every match anyway.
  const [collapsed, setCollapsed] = useState(() => new Set(read<string[]>(COLLAPSE_KEY, [])))
  const toggleFolder = (folder: string) => setCollapsed((o) => {
    const n = new Set(o)
    if (!n.delete(folder)) n.add(folder)
    write(COLLAPSE_KEY, [...n])
    return n
  })
  // ⌘K focuses the search box.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); searchRef.current?.focus() } }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [])
  // A chip opens a menu: "all" row, then one checked row per value.
  const chipMenu = (e: React.MouseEvent, key: "prof" | "folder" | "st" | "src", all: string, rows: [string, string][]) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    menu([
      { label: all, checked: f[key] === "all", testid: `${key}-opt-all`, onSelect: () => set({ [key]: "all" }) },
      "-",
      ...rows.map(([v, l]): MenuRow => ({ label: l, checked: f[key] === v, testid: `${key}-opt`, onSelect: () => set({ [key]: v }) })),
    ], r.left, r.bottom + 4)
  }
  const filtered = !!q || f.prof !== "all" || f.folder !== "all" || f.st !== "all" || f.src !== "all"
  const arch = (c: ChatInfo): MenuRow[] => [
    { label: "Open in focused pane", icon: I.chat, testid: "open-here", onSelect: () => onPick(c, "here") },
    { label: "Open in split right", icon: I.splitR, testid: "open-right", onSelect: () => onPick(c, "h") },
    { label: "Open in split down", icon: I.splitD, testid: "open-down", onSelect: () => onPick(c, "v") },
  ]
  const cliMenu = (s: CliSession): MenuRow[] => [
    { label: "Open in focused pane", icon: I.chat, testid: "open-here", onSelect: () => onPickSession(s, "here") },
    { label: "Open in split right", icon: I.splitR, testid: "open-right", onSelect: () => onPickSession(s, "h") },
    { label: "Open in split down", icon: I.splitD, testid: "open-down", onSelect: () => onPickSession(s, "v") },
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
        <button type="button" className={`filter-chip${f.prof !== "all" || f.folder !== "all" || f.st !== "all" || f.src !== "all" ? "" : " selected"}`} data-testid="filter-clear-chip" onClick={() => set({ ...F0, q: f.q })}>All</button>
        {shown && <button type="button" data-pop-trigger className={`filter-chip${f.prof !== "all" ? " selected" : ""}`} data-testid="filter-profile" aria-haspopup="menu"
          onClick={(e) => chipMenu(e, "prof", "All profiles", state.profiles.map((p) => [p.name, `${p.name}${quota[p.name] !== undefined ? ` · ${Math.round(quota[p.name]!)}%` : ""}`]))}>
          <span>{f.prof === "all" ? "Profile" : f.prof}</span>{I.chevD}</button>}
        <button type="button" data-pop-trigger className={`filter-chip${f.folder !== "all" ? " selected" : ""}`} data-testid="filter-folder" aria-haspopup="menu" title={f.folder !== "all" ? f.folder : undefined}
          onClick={(e) => chipMenu(e, "folder", "All folders", folders.map((x) => [x, base(x)]))}>
          <span>{f.folder === "all" ? "Folder" : base(f.folder)}</span>{I.chevD}</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.st !== "all" ? " selected" : ""}`} data-testid="filter-status" aria-haspopup="menu"
          onClick={(e) => chipMenu(e, "st", "All statuses", Object.entries(ST_LABEL))}>
          <span>{f.st === "all" ? "Status" : ST_LABEL[f.st]}</span>{I.chevD}</button>
        <button type="button" data-pop-trigger className={`filter-chip${f.src !== "all" ? " selected" : ""}`} data-testid="filter-source" aria-haspopup="menu"
          title="ccx chats, Claude Code sessions started elsewhere (terminal, IDE), or both"
          onClick={(e) => chipMenu(e, "src", "All sources", Object.entries(SRC_LABEL))}>
          <span>{f.src === "all" ? "Source" : SRC_LABEL[f.src]}</span>{I.chevD}</button>
      </div>
      <div className="slist">
        {!list.length && <div className="sempty">{state.chats.length || sessions.length ? "No chats match the filters." : "No chats yet."}
          {filtered && <button type="button" className="btn sm" data-testid="filter-clear" onClick={() => set(F0)}>Clear filters</button>}</div>}
        {[...groups].map(([folder, g]) => {
          const shut = collapsed.has(folder) && !q
          return (
          <div key={folder}>
            <button type="button" className={`grp folder-header${shut ? " shut" : ""}`} data-testid="folder-header" aria-expanded={!shut}
              title={`${folder}\n${shut ? "Click to show its chats" : "Click to hide its chats"}`} onClick={() => toggleFolder(folder)}>
              <span className="fold-chev" aria-hidden="true">{I.chevD}</span>
              <span className="folder-name">{I.folder}{base(folder)}</span><span className="n">{g.length}</span></button>
            {!shut && g.map((r) => {
              if (r.kind === "cli") return <CliItem key={r.s.sessionId} s={r.s} autoTo={autoTo} quota={quota} switchAt={switchAt} onClick={() => onPickSession(r.s, "here")}
                onMenu={(e) => { e.preventDefault(); menu(cliMenu(r.s), e.clientX, e.clientY) }} />
              const c = r.c
              const open = openIds.has(c.id)
              return <Item key={c.id} c={c} open={open} cur={c.id === focusChat} quota={quota} switchAt={switchAt} onClick={() => onPick(c, "here")}
                onMenu={(e) => { e.preventDefault(); menu(open ? paneMenu(c.id) : arch(c), e.clientX, e.clientY) }} />
            })}
          </div>
          )
        })}
      </div>
    </div>
  )
}
