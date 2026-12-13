import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { api, post } from "@/lib/api"
import { connectEvents } from "@/chat/events"
import { I } from "@/chat/icons"
import { close, leaf, leaves, MAX_PANES, setChat, setRatio, split, type Node } from "@/chat/layout"
import { NewChat } from "@/chat/NewChat"
import { Pane } from "@/chat/Pane"
import { OverlayProvider, useOverlay, type MenuRow } from "@/chat/overlay"
import { drafts, read, setAccountsShown, useAccountsShown, write } from "@/chat/prefs"
import { Sidebar, type Where } from "@/chat/Sidebar"
import { Split } from "@/chat/Split"
import { PoolBar, PoolDrawer } from "@/chat/Pool"
import { storeOf } from "@/chat/store"
import type { AppState, ChatInfo, CliSession, UsageInfo } from "@/chat/types"

const LAYOUT_KEY = "ccx-layout"
const THEME_KEY = "ccx-theme" // "light" | "dark" | null (follow the system)
const SIDE_KEY = "ccx-side-open"
const SIDE_W_KEY = "ccx-side-width"
const SIDE_W = 268, SIDE_MIN = 200, SIDE_MAX = 480
const clampSide = (w: number) => Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(w)))

const darkQuery = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null
const useSystemDark = () => useSyncExternalStore(
  (f) => { darkQuery?.addEventListener("change", f); return () => darkQuery?.removeEventListener("change", f) },
  () => darkQuery?.matches ?? false,
)

// Orange top line while any chat is busy (prototype #loader). Subscribes to every chat store.
function useAnyBusy(ids: string[]) {
  const key = ids.join(",")
  const sub = useCallback((f: () => void) => { const offs = ids.map((id) => storeOf(id).subscribe(f)); return () => offs.forEach((o) => o()) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return useSyncExternalStore(sub, () => ids.some((id) => storeOf(id).get().busy))
}

function AppInner() {
  const { menu: openMenu, toast } = useOverlay()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(true)
  const [tree, setTreeRaw] = useState<Node>(() => read<Node>(LAYOUT_KEY, leaf()))
  const [theme, setThemeRaw] = useState<"light" | "dark" | null>(() => read(THEME_KEY, null))
  const [sideOpen, setSideRaw] = useState(() => read(SIDE_KEY, window.innerWidth > 700))
  const [sideW, setSideWRaw] = useState(() => clampSide(read(SIDE_W_KEY, SIDE_W)))
  const setSideW = (w: number) => { const v = clampSide(w); setSideWRaw(v); write(SIDE_W_KEY, v) }
  const [poolOpen, setPool] = useState(false)
  const accounts = useAccountsShown() // false: accounts hidden everywhere, quota bar included
  const [focus, setFocus] = useState<string | null>(null)
  const setTree = (t: Node) => { setTreeRaw(t); write(LAYOUT_KEY, t) }
  const setSide = (v: boolean) => { setSideRaw(v); write(SIDE_KEY, v) }
  const systemDark = useSystemDark()
  const dark = theme ? theme === "dark" : systemDark
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme
    else delete document.documentElement.dataset.theme
  }, [theme])
  // Click toggles away from what is shown; picking the system's own value again means "follow the system".
  const toggleTheme = () => { const next = dark ? "light" : "dark"; const v = next === (systemDark ? "dark" : "light") ? null : next; setThemeRaw(v); write(THEME_KEY, v) }

  const [usage, setUsage] = useState<UsageInfo | null>(null)
  const [sessions, setSessions] = useState<CliSession[]>([])
  const loadSessions = useCallback(() => { api<{ sessions: CliSession[] }>("/api/sessions").then((r) => setSessions(r.sessions), () => {}) }, [])
  // Outside sessions change while ccx runs (terminal, IDE): refresh when the window comes back.
  useEffect(() => { loadSessions(); window.addEventListener("focus", loadSessions); return () => window.removeEventListener("focus", loadSessions) }, [loadSessions])
  const load = useCallback(() => {
    api<UsageInfo>("/api/usage").then(setUsage, () => {})
    return api<AppState>("/api/state").then(setState, (e) => setError(String(e.message ?? e)))
  }, [])
  useEffect(() => { load(); return connectEvents(setOnline, load) }, [load])
  const splitRef = useRef<(down: boolean) => void>(() => {})
  // ⌘D split right, ⌘⇧D split down (prototype v6), on the focused pane.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "d") { e.preventDefault(); splitRef.current(e.shiftKey) } }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [])

  const panes = leaves(tree)
  const openIds = useMemo(() => new Set(panes.map((l) => l.chatId).filter(Boolean) as string[]), [panes])
  // Every chat shown in a pane gets its history: live buffer, or the transcript for a chat from an earlier run.
  const openKey = [...openIds].sort().join(",")
  useEffect(() => { for (const id of openIds) if (!storeOf(id).get().items.length) post(`/api/chats/${id}/open`).catch(() => {}) }, [openKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const anyBusy = useAnyBusy(useMemo(() => (state?.chats ?? []).map((c) => c.id), [state]))

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>
  if (!state) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  const byId = new Map(state.chats.map((c) => [c.id, c]))
  const focused = panes.find((l) => l.id === focus) ?? panes[0]

  const pick = (c: ChatInfo, where: Where = "here") => {
    const opened = panes.find((l) => l.chatId === c.id)
    if (opened) { setFocus(opened.id); return }
    if (where !== "here") {
      const [t, nid] = split(tree, focused.id, where)
      if (nid) { setTree(setChat(t, nid, c.id)); setFocus(nid) }
    } else {
      const target = panes.find((l) => l.id === focus && !l.chatId) ?? panes.find((l) => !l.chatId) ?? focused
      setTree(setChat(tree, target.id, c.id))
    }
    if (window.innerWidth <= 700) setSide(false)
  }
  // An outside session becomes a ccx chat first, then opens like any chat.
  const pickSession = async (s: CliSession, where: Where = "here") => {
    try {
      const chat = await post<ChatInfo>("/api/chats/import", { sessionId: s.sessionId })
      setSessions((l) => l.filter((x) => x.sessionId !== s.sessionId))
      const st = await api<AppState>("/api/state"); setState(st)
      pick(st.chats.find((c) => c.id === chat.id) ?? { ...chat, live: false, busy: false }, where)
    } catch (e: any) { toast(String(e?.message ?? e)) }
  }
  // "New chat": reuse an empty pane, else turn the focused pane into a new chat. Never splits (split lives in ⋯).
  const newChat = () => {
    const empty = panes.find((l) => !l.chatId)
    if (empty) setFocus(empty.id)
    else setTree(setChat(tree, focused.id, null))
    if (window.innerWidth <= 700) setSide(false)
  }
  const doSplit = (id: string, dir: "h" | "v") => { const [t, nid] = split(tree, id, dir); if (nid) { setTree(t); setFocus(nid) } }
  const doClose = (id: string) => setTree(panes.length > 1 ? close(tree, id) : setChat(tree, id, null))
  const switchAt = usage?.switchAt ?? 90
  const quota = Object.fromEntries((usage?.usage ?? []).map((u) => [u.name, u.fiveHour]))
  const focusedProfile = focused.chatId ? (storeOf(focused.chatId).get().profile ?? byId.get(focused.chatId)?.profile) : undefined
  splitRef.current = (down) => doSplit(focused.id, down ? "v" : "h")
  // One menu for ⋯ and right click (prototype paneMenu).
  const paneMenu = (id: string, chat?: ChatInfo): MenuRow[] => [
    { label: "Split right", icon: I.splitR, kbd: "⌘D", disabled: panes.length >= MAX_PANES, testid: "split-right", onSelect: () => doSplit(id, "h") },
    { label: "Split down", icon: I.splitD, kbd: "⌘⇧D", disabled: panes.length >= MAX_PANES, testid: "split-down", onSelect: () => doSplit(id, "v") },
    "-",
    { label: "Rename", icon: I.pen, disabled: !chat, testid: "rename-pane", onSelect: () => setRenaming(id) },
    { label: "New chat in this pane", icon: I.plus, disabled: !chat, testid: "new-here", onSelect: () => setTree(setChat(tree, id, null)) },
    "-",
    { label: "Close pane", icon: I.x, disabled: panes.length < 2 && !chat, testid: "close-pane", onSelect: () => doClose(id) },
    { label: "Close other panes", icon: I.one, disabled: panes.length < 2, testid: "close-others", onSelect: () => { setTree(leaf(panes.find((l) => l.id === id)?.chatId ?? null)); setFocus(null) } },
  ]
  // Sends the focused pane's unsent text to every open chat that is idle.
  const bcText = focused.chatId ? (drafts.get(focused.chatId) ?? "").trim() : ""
  const broadcast = () => {
    const text = focused.chatId ? (drafts.get(focused.chatId) ?? "").trim() : ""
    if (!text) return
    for (const id of openIds) if (!storeOf(id).get().busy) post(`/api/chats/${id}/messages`, { text }).catch(() => {})
  }

  const render = (n: Node): React.ReactNode => {
    if (n.t === "s") return (
      <Split key={n.id} node={n} onRatio={(r) => setTreeRaw((t) => { const nt = setRatio(t, n.id, r); write(LAYOUT_KEY, nt); return nt })}>
        {[render(n.a), render(n.b)]}
      </Split>
    )
    const chat = n.chatId ? byId.get(n.chatId) : undefined
    const index = panes.findIndex((l) => l.id === n.id) + 1
    return (
      <div key={n.id} data-testid="pane-slot" data-leaf={n.id} onFocusCapture={() => setFocus(n.id)} onPointerDown={() => setFocus(n.id)}
        className={`pane${focused.id === n.id && panes.length > 1 ? " focus" : ""}`}
        onContextMenu={(e) => {
          if ((e.target as Element).closest("textarea, input, select")) return
          e.preventDefault(); setFocus(n.id); openMenu(paneMenu(n.id, chat), e.clientX, e.clientY)
        }}>
        {chat
          ? <Pane chat={chat} profiles={state.profiles} quota={quota} switchAt={switchAt} index={index} menu={() => paneMenu(n.id, chat)} onClose={() => doClose(n.id)} onChanged={load}
              renaming={renaming === n.id} setRenaming={(v) => setRenaming(v ? n.id : null)} />
          : <NewChat state={state} quota={quota} switchAt={switchAt} index={index} openIds={openIds} menu={() => paneMenu(n.id)} onClose={panes.length > 1 ? () => doClose(n.id) : undefined}
              onOpen={(c) => setTree(setChat(tree, n.id, c.id))}
              onCreated={(c) => { setState((s) => s && { ...s, chats: [...s.chats, c] }); setTree(setChat(tree, n.id, c.id)); load() }} />}
      </div>
    )
  }

  return (
    <>
      <div id="loader" aria-hidden="true" className={anyBusy ? "on" : ""} />
      <div className={`app${sideOpen ? "" : " noside"}${poolOpen ? " pooled" : ""}`} style={{ "--side-w": `${sideW}px` } as React.CSSProperties}>
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-btn" aria-label="Toggle chat list" title="Toggle chat list" aria-expanded={sideOpen} onClick={() => setSide(!sideOpen)}>{I.side}</button>
            <div className="brand"><span className="brand-logo" aria-hidden="true">cx</span>ccx chat</div>
            {!online && <span className="offline" role="status">{I.off}Server disconnected</span>}
          </div>
          <div className="topbar-right">
            <button className="broadcast-btn" data-testid="broadcast" disabled={openIds.size < 2 || !bcText} onClick={broadcast}
              title="Send the focused pane's draft to every idle pane">{I.bc}<span className="bc-label">Send to all panes</span></button>
            <button className="icon-btn" data-testid="quota-toggle" aria-pressed={accounts} aria-label="Show or hide accounts"
              title={accounts ? "Hide accounts (names and quota, for screen sharing)" : "Show accounts"} onClick={() => setAccountsShown(!accounts)}>{accounts ? I.eye : I.eyeOff}</button>
            <button className="icon-btn" data-testid="theme" aria-label="Toggle light / dark theme" title="Toggle theme" onClick={toggleTheme}>{dark ? I.sun : I.moon}</button>
          </div>
        </header>
        <div className="workspace">
          <aside className="sidebar" aria-label="Chats"><Sidebar state={state} openIds={openIds} focusChat={focused.chatId ?? undefined} quota={quota} switchAt={switchAt} sessions={sessions} onPickSession={pickSession} onPick={pick} onNew={newChat}
            onClose={() => setSide(false)} paneMenu={(cid) => { const l = panes.find((x) => x.chatId === cid)!; return paneMenu(l.id, byId.get(cid)) }} /></aside>
          {sideOpen && <SideResizer width={sideW} onWidth={setSideW} />}
          <main className="panes-stage">{render(tree)}</main>
          {poolOpen && accounts && <PoolDrawer info={usage} state={state} onClose={() => setPool(false)} onSaved={load} />}
          <div className="scrim" onClick={() => { setSide(false); setPool(false) }} />
        </div>
        {accounts && <PoolBar info={usage} active={focusedProfile} onOpen={() => setPool(!poolOpen)} />}
      </div>
    </>
  )
}

// Drag handle on the sidebar's right edge (same pointer-capture drag as Split). Arrows ±16px, double-click resets.
function SideResizer({ width, onWidth }: { width: number; onWidth: (w: number) => void }) {
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const side = e.currentTarget.previousElementSibling
    if (!side) return
    e.preventDefault()
    const d = e.currentTarget, app = d.closest(".app"), box = side.getBoundingClientRect()
    const grab = e.clientX - box.right // where in the handle the pointer took it, so the edge does not jump
    d.setPointerCapture(e.pointerId)
    d.classList.add("drag"); app?.classList.add("resizing")
    const move = (ev: PointerEvent) => onWidth(ev.clientX - grab - box.left)
    const up = () => { d.classList.remove("drag"); app?.classList.remove("resizing"); d.removeEventListener("pointermove", move); d.removeEventListener("pointerup", up) }
    d.addEventListener("pointermove", move)
    d.addEventListener("pointerup", up)
  }
  const key = (e: React.KeyboardEvent) => {
    const step = ({ ArrowLeft: -16, ArrowRight: 16 } as Record<string, number>)[e.key]
    if (step) { e.preventDefault(); onWidth(width + step) }
  }
  return <div className="side-resizer" data-testid="side-resizer" tabIndex={0} role="separator" aria-orientation="vertical" aria-label="Drag to resize chat list"
    aria-valuenow={width} aria-valuemin={SIDE_MIN} aria-valuemax={SIDE_MAX} title="Drag to resize, double-click to reset"
    onPointerDown={down} onKeyDown={key} onDoubleClick={() => onWidth(SIDE_W)} />
}

export function App() {
  return <OverlayProvider><AppInner /></OverlayProvider>
}

export default App
