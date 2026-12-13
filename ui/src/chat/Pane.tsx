import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { post } from "@/lib/api"
import { I } from "./icons"
import { Messages, MODES, modeName, modelName, type Answer } from "./Message"
import { useOverlay, type MenuRow } from "./overlay"
import { AccountPill, accountRows, accountView, EffortPick, ProfileChip, type Quota } from "./account"
import { drafts, useAcct } from "./prefs"
import { STATUS, statusOf } from "./status"
import { storeOf } from "./store"
import { useSlash } from "./slash"
import { useImages } from "./images"
import type { ChatInfo, ProfileInfo } from "./types"

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
export const MODELS = ["opus", "sonnet", "haiku"] as const
const SUGGEST = ["Run tests", "Review the current diff", "Commit changes", "Summarize what was done"]

interface Props {
  chat: ChatInfo
  profiles: ProfileInfo[]
  quota: Quota // 5h usage % per profile, for the account pill and menu
  switchAt: number
  index: number // P1, P2… in the header
  menu: () => MenuRow[] // shared pane menu (⋯ and right click)
  onClose?: () => void // quick close (×): closes the pane, or empties the last one
  renaming: boolean
  setRenaming: (v: boolean) => void
  onChanged: () => void // reload the chat list after a server-side change
}

// One chat pane: header `.ph` (P badge, title, path, account pill, status), `.body` messages, composer `.cw`.
// Rendered inside App's `.pane` element; `display: contents` keeps that flex column.
export function Pane({ chat, profiles, quota, switchAt, index, menu, onClose, renaming, setRenaming, onChanged }: Props) {
  const { menu: openMenu, toast } = useOverlay()
  const store = storeOf(chat.id)
  const acctName = useAcct()
  const s = useSyncExternalStore(store.subscribe, store.get)
  const [draft, setDraft] = useState("")
  useEffect(() => { drafts.set(chat.id, draft) }, [chat.id, draft])
  const [error, setError] = useState<string | null>(null)
  const slash = useSlash({ folder: chat.folder, sessionId: s.sessionId, draft, setDraft })
  const att = useImages()
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [s.items])

  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e) => setError(String(e.message ?? e)))
  // Pasted images go with the composer's text only (not with suggestion chips).
  const send = (raw = draft) => {
    const text = raw.trim()
    const images = raw === draft ? att.payload() : []
    if ((!text && !images.length) || s.busy) return
    if (raw === draft) { setDraft(""); att.clear() }
    stick.current = true
    run(post(`/api/chats/${chat.id}/messages`, images.length ? { text, images } : { text }))
  }
  const canSend = !!draft.trim() || att.images.length > 0
  const stop = () => run(post(`/api/chats/${chat.id}/interrupt`))
  const answer: Answer = (requestId, allow, always, o) => run(post(`/api/chats/${chat.id}/permission`, { requestId, allow, always, ...o }))
  const mode = s.mode ?? chat.mode ?? "default"
  // Works mid-turn too: a running claude switches at once.
  const setMode = (m: string) => { if (m !== mode) run(post(`/api/chats/${chat.id}/mode`, { mode: m }).then(onChanged)) }
  const cycleMode = () => setMode(MODES[(MODES.findIndex((x) => x[0] === mode) + 1) % MODES.length][0])
  const setProfile = (profile: string) => {
    if (profile === (chat.pinned ? chat.profile : "auto")) return
    run(post(`/api/chats/${chat.id}/profile`, { profile }).then(() => {
      onChanged()
      if (profile === "auto") toast("Pane is now on Auto. ccx picks the account by threshold from the next turn.")
    }))
  }
  const setModel = (model: string) => run(post(`/api/chats/${chat.id}/model`, { model }).then(() => { onChanged(); toast(`Next turn runs on ${modelName(model)}.`) }))
  const setEffort = (effort: string) => {
    if (effort === (chat.effort ?? "default")) return
    run(post(`/api/chats/${chat.id}/effort`, { effort }).then(() => { onChanged(); toast(`Next turn runs with effort ${effort}.`) }))
  }
  const rename = (v: string | null) => {
    setRenaming(false)
    if (v === null || !v.trim() || v.trim() === chat.title) return
    run(post(`/api/chats/${chat.id}/title`, { title: v }).then(onChanged))
  }

  const st = statusOf(s)
  const [cls, txt] = STATUS[st]
  const stIcon = st === "thinking" || st === "tool" || st === "streaming" ? I.spin : st === "waiting" ? I.warn : null
  const acct = s.profile ?? chat.profile
  const curModel = chat.model ?? MODELS.find((m) => s.model?.includes(m)) ?? ""
  const sessionId = s.sessionId ?? chat.sessionId
  const at = (e: React.MouseEvent, dx = 0) => { const r = e.currentTarget.getBoundingClientRect(); return [r.left + dx, r.bottom + 4] as const }
  const v = accountView(chat.pinned, acct, quota, switchAt)
  const profMenu = (): MenuRow[] => accountRows({ pinned: chat.pinned, current: chat.profile, autoTo: acct, profiles: profiles.map((p) => p.name), quota, pick: setProfile })
  const mTip = s.busy ? "Running. Change the model when this turn ends (or stop it)." : "Model for the next turn. Switching models mid-chat keeps the session."
  const fTip = sessionId ? "This chat has a session. --resume is tied to its folder, so start a new chat for another folder." : "Working folder of this chat"

  return (
    <section data-testid="pane" className="contents" onKeyDown={(e) => { if (e.key === "Escape" && s.busy && !renaming) { e.preventDefault(); stop() } }}>
      <header className="ph">
        <div className="ttl">
          <span className="pane-index-badge" data-testid="pane-index">P{index}</span>
          {renaming
            ? <input className="ren" autoFocus defaultValue={chat.title} maxLength={80} aria-label="Chat title" data-testid="rename"
                onFocus={(e) => e.currentTarget.select()} onBlur={(e) => rename(e.currentTarget.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); rename(e.currentTarget.value) } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); rename(null) } }} />
            : <b onDoubleClick={() => setRenaming(true)} title="Double-click to rename">{chat.title}</b>}
          <span className="path-pill" title={chat.folder}>{I.folder}<span>{short(chat.folder)}</span></span>
        </div>
        {mode !== "default" && <span className={`mode-badge ${mode}`} data-testid="mode-badge" title={MODES.find((x) => x[0] === mode)?.[2]}>{modeName(mode)}</span>}
        <AccountPill v={v} testid="profile-chip" onClick={(e) => openMenu(profMenu(), ...at(e, e.currentTarget.offsetWidth - 248))} />
        <span className={`st ${cls}`} data-testid="status">{stIcon}{txt}{st === "done" && s.durationMs ? ` · ${Math.max(1, Math.round(s.durationMs / 1000))}s` : ""}</span>
        <button type="button" className="ibtn" data-testid="pane-menu" data-pop-trigger aria-label="Pane menu" aria-haspopup="menu"
          onClick={(e) => openMenu(menu(), ...at(e, e.currentTarget.offsetWidth - 240))}>{I.more}</button>
        {onClose && <button type="button" className="ibtn" data-testid="pane-close" aria-label="Close pane" title="Close pane" onClick={onClose}>{I.x}</button>}
      </header>
      <div className="main">
        <div ref={scroller} className="body" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
          {s.items.length === 0 && <p className="note">Type a message to start. Claude runs in <code>{short(chat.folder)}</code> on profile {acctName(chat.profile)}.</p>}
          <Messages items={s.items} busy={s.busy} profile={acct} model={s.model ?? chat.model} pinned={chat.pinned} onAnswer={answer} onToAuto={() => setProfile("auto")} />
        </div>
        <form className="cw" onSubmit={(e) => { e.preventDefault(); send() }}>
          <div className="chips">
            {s.items.length > 0 && !s.busy && SUGGEST.map((t) => <button key={t} type="button" className="sg" onClick={() => send(t)}>{t}</button>)}
          </div>
          <div className="composer">
            {slash.menu}
            {att.strip}
            <textarea data-testid="composer" rows={2} aria-label="Message" value={draft}
              placeholder={s.busy ? "Running… type ahead, send when done" : "Continue conversation… Enter to send, Shift+Enter for new line, ⌘V pastes images"}
              onChange={(e) => setDraft(e.target.value)} onPaste={att.onPaste}
              onKeyDown={(e) => {
                if (slash.onKeyDown(e)) return
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
                else if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); cycleMode() }
              }} />
            <div className="cfoot">
              <label className={`tipw${s.busy ? " lock" : ""}`} data-tip={mTip} data-testid="model-tag">{I.cpu}
                <select data-testid="model" aria-label="Model" disabled={s.busy} value={curModel} onChange={(e) => setModel(e.target.value)}>
                  {!curModel && <option value="">Default</option>}
                  {MODELS.map((m) => <option key={m} value={m}>{modelName(m)}</option>)}
                </select>
              </label>
              <EffortPick value={chat.effort} disabled={s.busy} onPick={setEffort} />
              <button type="button" className={`effort-btn mode-btn ${mode}`} data-testid="mode" data-pop-trigger aria-haspopup="menu" title="Permission mode (Shift+Tab in the message box cycles)"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  openMenu([{ header: "Permission mode · Shift+Tab" }, ...MODES.map(([m, l, d]): MenuRow => ({ label: l, checked: m === mode, testid: "mode-opt", extra: <span className="desc">{d}</span>, onSelect: () => setMode(m) }))], r.left, r.top - 8 - 200)
                }}>{modeName(mode)}{I.down}</button>
              <label className="tipw lock" data-tip={fTip}>{I.folder}
                <select aria-label="Folder" disabled value={chat.folder}><option value={chat.folder}>{base(chat.folder)}</option></select>
              </label>
              <span className="composer-right">
              <ProfileChip v={v} title="Profile the next message runs on" />
              <span className="sid mono" data-testid="session">{sessionId ? `session ${sessionId.slice(0, 8)}` : "no session"}</span>
              {s.busy
                ? <button type="button" className="send stop" data-testid="stop" aria-label="Stop (Esc)" title="Stop (Esc)" onClick={stop}>{I.stop}</button>
                : <button type="submit" className={`send${canSend ? " ready" : ""}`} data-testid="send" aria-label="Send (Enter)" title="Send (Enter)" disabled={!canSend}>{I.send}</button>}
              </span>
            </div>
          </div>
          {error && <p className="note err-c">{error}</p>}
        </form>
      </div>
    </section>
  )
}
