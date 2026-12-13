import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { api, post } from "@/lib/api"
import { connectEvents } from "@/chat/events"
import { I } from "@/chat/icons"
import { close, leaf, leaves, MAX_PANES, setChat, setRatio, split, type Node } from "@/chat/layout"
import { NewChat } from "@/chat/NewChat"
import { Pane } from "@/chat/Pane"
import { OverlayProvider, useOverlay, type MenuRow } from "@/chat/overlay"
import { drafts, NamesCtx, read, write } from "@/chat/prefs"
import { Sidebar, type Where } from "@/chat/Sidebar"
import { Split } from "@/chat/Split"
import { PoolBar, PoolDrawer } from "@/chat/Pool"
import { storeOf } from "@/chat/store"
import type { AppState, ChatInfo, UsageInfo } from "@/chat/types"

const LAYOUT_KEY = "ccx-layout"
const EYE_KEY = "ccx-show-names"
const THEME_KEY = "ccx-theme" // "light" | "dark" | null (follow the system)
const SIDE_KEY = "ccx-side-open"
const QUOTA_KEY = "ccx-show-quota"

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
  const { menu: openMenu } = useOverlay()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(true)
  const [tree, setTreeRaw] = useState<Node>(() => read<Node>(LAYOUT_KEY, leaf()))
  const [show, setShowRaw] = useState(() => read(EYE_KEY, true))
  const [theme, setThemeRaw] = useState<"light" | "dark" | null>(() => read(THEME_KEY, null))
  const [sideOpen, setSideRaw] = useState(() => read(SIDE_KEY, window.innerWidth > 700))
  const [poolOpen, setPool] = useState(false)
  const [quotaBar, setQuotaRaw] = useState(() => read(QUOTA_KEY, true))
  const setQuotaBar = (v: boolean) => { setQuotaRaw(v); write(QUOTA_KEY, v) }
  const [focus, setFocus] = useState<string | null>(null)
  const setTree = (t: Node) => { setTreeRaw(t); write(LAYOUT_KEY, t) }
  const setShow = (v: boolean) => { setShowRaw(v); write(EYE_KEY, v) }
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

  const label = useCallback((p: string) => {
    if (show || !state) return p
    return `Account ${state.profiles.findIndex((x) => x.name === p) + 1}`
  }, [show, state])

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>
  if (!state) return <p className="p-6 text-sm text-muted-foreground">Đang tải…</p>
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
  // "Chat mới": reuse an empty pane, else split the focused one, else clear the focused one.
  const newChat = () => {
    const empty = panes.find((l) => !l.chatId)
    if (empty) setFocus(empty.id)
    else { const [t, nid] = split(tree, focused.id, "h"); if (nid) { setTree(t); setFocus(nid) } else setTree(setChat(tree, focused.id, null)) }
    if (window.innerWidth <= 700) setSide(false)
  }
  const doSplit = (id: string, dir: "h" | "v") => { const [t, nid] = split(tree, id, dir); if (nid) { setTree(t); setFocus(nid) } }
  const doClose = (id: string) => setTree(panes.length > 1 ? close(tree, id) : setChat(tree, id, null))
  const quota = Object.fromEntries((usage?.usage ?? []).map((u) => [u.name, u.fiveHour]))
  const focusedProfile = focused.chatId ? (storeOf(focused.chatId).get().profile ?? byId.get(focused.chatId)?.profile) : undefined
  splitRef.current = (down) => doSplit(focused.id, down ? "v" : "h")
  // One menu for ⋯ and right click (prototype paneMenu).
  const paneMenu = (id: string, chat?: ChatInfo): MenuRow[] => [
    { label: "Split phải", icon: I.splitR, kbd: "⌘D", disabled: panes.length >= MAX_PANES, testid: "split-right", onSelect: () => doSplit(id, "h") },
    { label: "Split xuống", icon: I.splitD, kbd: "⌘⇧D", disabled: panes.length >= MAX_PANES, testid: "split-down", onSelect: () => doSplit(id, "v") },
    "-",
    { label: "Đổi tên", icon: I.pen, disabled: !chat, testid: "rename-pane", onSelect: () => setRenaming(id) },
    { label: "Chat mới trong pane này", icon: I.plus, disabled: !chat, testid: "new-here", onSelect: () => setTree(setChat(tree, id, null)) },
    "-",
    { label: "Đóng pane", icon: I.x, disabled: panes.length < 2 && !chat, testid: "close-pane", onSelect: () => doClose(id) },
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
    return (
      <div key={n.id} data-testid="pane-slot" data-leaf={n.id} onFocusCapture={() => setFocus(n.id)} onPointerDown={() => setFocus(n.id)}
        className={`pane${focused.id === n.id && panes.length > 1 ? " focus" : ""}`}
        onContextMenu={(e) => {
          if ((e.target as Element).closest("textarea, input, select")) return
          e.preventDefault(); setFocus(n.id); openMenu(paneMenu(n.id, chat), e.clientX, e.clientY)
        }}>
        {chat
          ? <Pane chat={chat} profiles={state.profiles} quota={quota} menu={() => paneMenu(n.id, chat)} onChanged={load}
              renaming={renaming === n.id} setRenaming={(v) => setRenaming(v ? n.id : null)} />
          : <NewChat state={state} openIds={openIds} menu={() => paneMenu(n.id)}
              onOpen={(c) => setTree(setChat(tree, n.id, c.id))}
              onCreated={(c) => { setState((s) => s && { ...s, chats: [...s.chats, c] }); setTree(setChat(tree, n.id, c.id)); load() }} />}
      </div>
    )
  }

  return (
    <NamesCtx.Provider value={label}>
      <div id="loader" aria-hidden="true" className={anyBusy ? "on" : ""} />
      <div className={`app${sideOpen ? "" : " noside"}${poolOpen ? " pooled" : ""}`}>
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-btn" aria-label="Ẩn hoặc hiện danh sách chat" aria-expanded={sideOpen} onClick={() => setSide(!sideOpen)}>{I.side}</button>
            <div className="brand"><span className="brand-logo" aria-hidden="true">cx</span>ccx chat</div>
            <span className="divider-v" />
            <div className="pane-controls" role="group" aria-label="Bố cục pane">
              <button type="button" className={`pane-pill-btn${panes.length === 1 ? " active" : ""}`} data-testid="one-pane"
                onClick={() => { setTree(leaf(focused.chatId)); setFocus(null) }}>{I.one}1 pane</button>
              <button type="button" className="pane-pill-btn" data-testid="top-split-right" disabled={panes.length >= MAX_PANES}
                onClick={() => doSplit(focused.id, "h")}>{I.splitR}Split phải <span className="kbd">⌘D</span></button>
              <button type="button" className="pane-pill-btn" data-testid="top-split-down" disabled={panes.length >= MAX_PANES}
                onClick={() => doSplit(focused.id, "v")}>{I.splitD}Split xuống <span className="kbd">⌘⇧D</span></button>
            </div>
            {!online && <span className="offline" role="status">{I.off}Mất kết nối server</span>}
          </div>
          <div className="topbar-right">
            <button className="broadcast-btn" data-testid="broadcast" disabled={openIds.size < 2 || !bcText} onClick={broadcast}
              title="Gửi nội dung ở pane đang chọn cho mọi pane">{I.bc}<span className="bc-label">Gửi mọi pane</span></button>
            <button className="icon-btn" data-testid="eye" aria-pressed={!show} aria-label="Ẩn hoặc hiện tên profile"
              title={show ? "Ẩn tên profile" : "Hiện tên profile"} onClick={() => setShow(!show)}>{show ? I.eye : I.eyeOff}</button>
            <button className={`icon-btn${quotaBar ? " active" : ""}`} data-testid="quota-toggle" aria-pressed={quotaBar} aria-label="Ẩn hoặc hiện thanh quota"
              title={quotaBar ? "Ẩn thanh quota" : "Hiện thanh quota"} onClick={() => setQuotaBar(!quotaBar)}>{I.gauge}</button>
            <button className="icon-btn" data-testid="theme" aria-label="Đổi giao diện sáng hoặc tối" onClick={toggleTheme}>{dark ? I.sun : I.moon}</button>
          </div>
        </header>
        <div className="workspace">
          <aside className="sidebar" aria-label="Danh sách chat"><Sidebar state={state} openIds={openIds} focusChat={focused.chatId ?? undefined} quota={quota} onPick={pick} onNew={newChat}
            onClose={() => setSide(false)} paneMenu={(cid) => { const l = panes.find((x) => x.chatId === cid)!; return paneMenu(l.id, byId.get(cid)) }} /></aside>
          <main className="panes-stage">{render(tree)}</main>
          {poolOpen && <PoolDrawer info={usage} state={state} onClose={() => setPool(false)} onSaved={load} />}
          <div className="scrim" onClick={() => { setSide(false); setPool(false) }} />
        </div>
        {quotaBar && <PoolBar info={usage} active={focusedProfile} onOpen={() => setPool(!poolOpen)} />}
      </div>
    </NamesCtx.Provider>
  )
}

export function App() {
  return <OverlayProvider><AppInner /></OverlayProvider>
}

export default App
