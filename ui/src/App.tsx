import { useCallback, useEffect, useMemo, useState } from "react"
import { Eye, EyeOff, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu"
import { Input } from "@/components/ui/input"
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { api, post } from "@/lib/api"
import { connectEvents } from "@/chat/events"
import { close, leaf, leaves, MAX_PANES, setChat, setRatio, split, type Node } from "@/chat/layout"
import { NewChat } from "@/chat/NewChat"
import { Pane } from "@/chat/Pane"
import { NamesCtx, read, write } from "@/chat/prefs"
import { Sidebar } from "@/chat/Sidebar"
import { Pool } from "@/chat/Pool"
import { storeOf } from "@/chat/store"
import type { AppState, ChatInfo, UsageInfo } from "@/chat/types"

const LAYOUT_KEY = "ccx-layout"
const EYE_KEY = "ccx-show-names"

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(true)
  const [tree, setTreeRaw] = useState<Node>(() => read<Node>(LAYOUT_KEY, leaf()))
  const [show, setShowRaw] = useState(() => read(EYE_KEY, true))
  const [focus, setFocus] = useState<string | null>(null)
  const [all, setAll] = useState("")
  const setTree = (t: Node) => { setTreeRaw(t); write(LAYOUT_KEY, t) }
  const setShow = (v: boolean) => { setShowRaw(v); write(EYE_KEY, v) }

  const [usage, setUsage] = useState<UsageInfo | null>(null)
  const load = useCallback(() => {
    api<UsageInfo>("/api/usage").then(setUsage, () => {})
    return api<AppState>("/api/state").then(setState, (e) => setError(String(e.message ?? e)))
  }, [])
  useEffect(() => { load(); return connectEvents(setOnline, load) }, [load])

  const panes = leaves(tree)
  const openIds = useMemo(() => new Set(panes.map((l) => l.chatId).filter(Boolean) as string[]), [panes])
  // Every chat shown in a pane gets its history: live buffer, or the transcript for a chat from an earlier run.
  const openKey = [...openIds].sort().join(",")
  useEffect(() => { for (const id of openIds) if (!storeOf(id).get().items.length) post(`/api/chats/${id}/open`).catch(() => {}) }, [openKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const label = useCallback((p: string) => {
    if (show || !state) return p
    return `Account ${state.profiles.findIndex((x) => x.name === p) + 1}`
  }, [show, state])

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>
  if (!state) return <p className="p-6 text-sm text-muted-foreground">Đang tải…</p>
  const byId = new Map(state.chats.map((c) => [c.id, c]))

  const pick = (c: ChatInfo) => {
    if (openIds.has(c.id)) return
    const target = panes.find((l) => l.id === focus && !l.chatId) ?? panes.find((l) => !l.chatId) ?? panes.find((l) => l.id === focus) ?? panes[0]
    setTree(setChat(tree, target.id, c.id))
  }
  const doSplit = (id: string, dir: "h" | "v") => { const [t, nid] = split(tree, id, dir); if (nid) { setTree(t); setFocus(nid) } }
  const doClose = (id: string) => setTree(panes.length > 1 ? close(tree, id) : setChat(tree, id, null))
  const broadcast = (e: React.FormEvent) => {
    e.preventDefault()
    const text = all.trim()
    if (!text) return
    setAll("")
    for (const id of openIds) if (!storeOf(id).get().busy) post(`/api/chats/${id}/messages`, { text }).catch(() => {})
  }

  const render = (n: Node): React.ReactNode => {
    if (n.t === "s") return (
      <ResizablePanelGroup key={n.id} orientation={n.dir === "h" ? "horizontal" : "vertical"}
        defaultLayout={n.r ? { [`${n.id}-a`]: n.r, [`${n.id}-b`]: 100 - n.r } : undefined}
        onLayoutChanged={(l) => { const r = l[`${n.id}-a`]; if (r && Math.abs(r - (n.r ?? 50)) > 0.5) setTreeRaw((t) => { const nt = setRatio(t, n.id, Math.round(r * 10) / 10); write(LAYOUT_KEY, nt); return nt }) }}>
        <ResizablePanel id={`${n.id}-a`} minSize="15">{render(n.a)}</ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel id={`${n.id}-b`} minSize="15">{render(n.b)}</ResizablePanel>
      </ResizablePanelGroup>
    )
    const chat = n.chatId ? byId.get(n.chatId) : undefined
    const closeBtn = panes.length > 1 || chat
      ? <Button size="icon-xs" variant="ghost" aria-label="Đóng pane" data-testid="close-pane" onClick={() => doClose(n.id)}><X /></Button>
      : null
    return (
      <ContextMenu key={n.id}>
        <ContextMenuTrigger data-testid="pane-slot" data-leaf={n.id} onFocusCapture={() => setFocus(n.id)} onPointerDown={() => setFocus(n.id)}
          className={`block h-full min-h-0 ${focus === n.id && panes.length > 1 ? "ring-1 ring-inset ring-primary/30" : ""}`}>
          {chat
            ? <Pane chat={chat} extra={closeBtn} />
            : <div className="relative h-full overflow-y-auto">
                {closeBtn && <div className="absolute top-2 right-2">{closeBtn}</div>}
                <NewChat state={state} onCreated={(c) => { setState((s) => s && { ...s, chats: [...s.chats, c] }); setTree(setChat(tree, n.id, c.id)) }} />
              </div>}
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem disabled={panes.length >= MAX_PANES} onClick={() => doSplit(n.id, "h")}>Split phải</ContextMenuItem>
          <ContextMenuItem disabled={panes.length >= MAX_PANES} onClick={() => doSplit(n.id, "v")}>Split xuống</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!chat} onClick={() => setTree(setChat(tree, n.id, null))}>Chat mới trong pane này</ContextMenuItem>
          <ContextMenuItem disabled={panes.length < 2 && !chat} onClick={() => doClose(n.id)}>Đóng pane</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  return (
    <NamesCtx.Provider value={label}>
      <div className="flex h-svh flex-col">
        <div className="flex items-center gap-3 border-b px-4 py-2 text-sm">
          <span className="font-heading font-medium">ccx chat</span>
          {!online && <span className="text-xs text-destructive">mất kết nối server</span>}
          <span className="text-xs text-muted-foreground">{panes.length}/{MAX_PANES} pane · chuột phải để split</span>
          {openIds.size > 1 && (
            <form onSubmit={broadcast} className="ml-auto flex w-full max-w-md items-center gap-2">
              <Input data-testid="broadcast" value={all} onChange={(e) => setAll(e.target.value)} placeholder={`Gửi cho ${openIds.size} pane…`} className="h-7 text-xs" />
              <Button type="submit" size="sm" variant="outline" disabled={!all.trim()}>Gửi tất cả</Button>
            </form>
          )}
          <Button size="icon-sm" variant="ghost" className={openIds.size > 1 ? "" : "ml-auto"} data-testid="eye" aria-pressed={show}
            title={show ? "Ẩn tên profile" : "Hiện tên profile"} onClick={() => setShow(!show)}>{show ? <Eye /> : <EyeOff />}</Button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="w-64 shrink-0"><Sidebar state={state} openIds={openIds} onPick={pick} /></div>
          <main className="min-h-0 min-w-0 flex-1">{render(tree)}</main>
        </div>
        <Pool info={usage} state={state} onSaved={load} />
      </div>
    </NamesCtx.Provider>
  )
}

export default App
