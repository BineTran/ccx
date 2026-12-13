import { useState } from "react"
import { post } from "@/lib/api"
import { I } from "./icons"
import { modelName } from "./Message"
import { AccountPill, accountRows, accountView, EffortPick, predictAuto, ProfileChip, type Quota } from "./account"
import { useOverlay, type MenuRow } from "./overlay"
import { MODELS } from "./Pane"
import { useSlash } from "./slash"
import { useImages } from "./images"
import type { AppState, ChatInfo } from "./types"

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
const OTHER = "\u0000other"
const CARDS = [
  { tone: "emerald", icon: I.test, t: "Run tests", d: "Run directory test suite and report failures", prompt: "Run the test suite in the current directory and report any failures." },
  { tone: "indigo", icon: I.review, t: "Review diff", d: "Read uncommitted changes and flag bugs", prompt: "Inspect all uncommitted git diff changes, check edge cases, and flag potential bugs." },
  { tone: "amber", icon: I.git, t: "Commit", d: "Write a commit message and commit", prompt: "Write a commit message for the current changes and commit them." },
  { tone: "rose", icon: I.doc, t: "Explain code", d: "Summarize the main flow with file:line", prompt: "Explain the main flow of this repo with file:line references." },
]

export function ago(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  return h < 48 ? "yesterday" : `${Math.round(h / 24)}d`
}

interface Props {
  state: AppState
  quota: Quota
  switchAt: number
  index: number
  menu: () => MenuRow[]
  onClose?: () => void // quick close (×): closes the pane, or empties the last one
  onCreated: (c: ChatInfo) => void
  onOpen: (c: ChatInfo) => void
  openIds: Set<string>
}

// Empty pane: hero, highlighted composer (model / effort / folder / profile picked before the
// first message), suggestion cards and recent chats of the folder. The first send creates the chat.
export function NewChat({ state, quota, switchAt, index, menu, onClose, onCreated, onOpen, openIds }: Props) {
  const { menu: openMenu } = useOverlay()
  const folders = [...new Set([state.cwd, ...state.recentFolders].filter((f): f is string => !!f))]
  const [folder, setFolder] = useState(folders[0] ?? "")
  const [typing, setTyping] = useState(!folders.length)
  const [profile, setProfile] = useState("auto")
  const [model, setModel] = useState<string>("")
  const [effort, setEffort] = useState("default")
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const slash = useSlash({ folder, draft, setDraft })
  const att = useImages()

  // Pasted images go with the composer's text only (not with the suggestion cards).
  const send = (raw = draft) => {
    const text = raw.trim()
    const images = raw === draft ? att.payload() : []
    if ((!text && !images.length) || busy) return
    if (!folder.trim()) { setError("Pick a folder first."); setTyping(true); return }
    setBusy(true)
    post<ChatInfo>("/api/chats", { folder, profile, ...(model ? { model } : {}), ...(effort !== "default" ? { effort } : {}) })
      .then(async (c) => { await post(`/api/chats/${c.id}/messages`, images.length ? { text, images } : { text }); if (images.length) att.clear(); onCreated({ ...c, live: true, busy: true }) })
      .catch((e) => { setError(String(e.message ?? e)); setBusy(false) })
  }
  const autoTo = predictAuto(state.profiles.map((p) => p.name), quota, switchAt, state.defaultProfile)
  const v = accountView(profile !== "auto", profile === "auto" ? autoTo : profile, quota, switchAt)
  const profMenu = (): MenuRow[] => accountRows({ pinned: profile !== "auto", current: profile, autoTo, profiles: state.profiles.map((p) => p.name), quota, pick: setProfile })
  const at = (e: React.MouseEvent, dx = 0) => { const r = e.currentTarget.getBoundingClientRect(); return [r.left + dx, r.bottom + 4] as const }
  const recent = state.chats.filter((c) => c.folder === folder && !openIds.has(c.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4)
  const autoTip = profile === "auto" ? "Predicted: the server picks the account with the lowest 5-hour use when the chat is created." : undefined

  return (
    <section data-testid="new-chat" className="contents">
      <header className="ph">
        <div className="ttl"><span className="pane-index-badge" data-testid="pane-index">P{index}</span><b>New chat</b><span className="path-pill" title={folder || undefined}>{I.folder}<span>{folder ? short(folder) : "no folder yet"}</span></span></div>
        <AccountPill v={v} testid="profile" onClick={(e) => openMenu(profMenu(), ...at(e, e.currentTarget.offsetWidth - 248))} />
        <span className="st"><span className="pdot" />idle</span>
        <button type="button" className="ibtn" data-testid="pane-menu" data-pop-trigger aria-label="Pane menu" aria-haspopup="menu"
          onClick={(e) => openMenu(menu(), ...at(e, e.currentTarget.offsetWidth - 240))}>{I.more}</button>
        {onClose && <button type="button" className="ibtn" data-testid="pane-close" aria-label="Close pane" title="Close pane" onClick={onClose}>{I.x}</button>}
      </header>
      <div className="main empty">
        <div className="body">
          <div className="hero"><span className="hero-emblem" aria-hidden="true">cx</span><h2>New chat</h2>
            <p>in <code>{folder ? short(folder) : "…"}</code> <span>•</span> using <ProfileChip v={v} title={autoTip} />
              <span className="muted">({profile === "auto" ? `auto · ${switchAt}% threshold` : "pinned"}{model ? ` · ${modelName(model)}` : ""})</span></p></div>
        </div>
        <form className="cw" onSubmit={(e) => { e.preventDefault(); send() }}>
          <div className="chips" />
          <div className="composer hl">
            {slash.menu}
            {att.strip}
            <textarea data-testid="composer" rows={2} aria-label="Message" value={draft} autoFocus
              placeholder={`Ask anything in ${folder ? base(folder) : "this folder"}... (Enter to send, Shift+Enter for new line)`}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={att.onPaste}
              onKeyDown={(e) => { if (slash.onKeyDown(e)) return; if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
            <div className="cfoot">
              <label className="tipw" data-tip="Model for the first turn. Switching models mid-chat keeps the current session.">{I.cpu}
                <select data-testid="model" aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
                  <option value="">Default</option>
                  {MODELS.map((m) => <option key={m} value={m}>{modelName(m)}</option>)}
                </select>
              </label>
              <EffortPick value={effort} onPick={setEffort} />
              <label className="tipw" data-tip="Working folder. Fixed once the first message is sent.">{I.folder}
                {typing
                  ? <input data-testid="folder" className="mono" style={{ border: 0, background: "transparent", width: 220, fontSize: 12.5 }} autoFocus={!folders.length}
                      value={folder} placeholder="~/work/du-an" onChange={(e) => setFolder(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Escape" && folders.length) { e.preventDefault(); setTyping(false); setFolder(folders[0]) } }} />
                  : <select data-testid="folder" aria-label="Folder" value={folder}
                      onChange={(e) => { if (e.target.value === OTHER) { setTyping(true); setFolder("") } else setFolder(e.target.value) }}>
                      {folders.map((f) => <option key={f} value={f} title={f}>{base(f)}{f === state.cwd ? " (current)" : ""}</option>)}
                      <option value={OTHER}>Other folder…</option>
                    </select>}
              </label>
              <span className="composer-right">
              <ProfileChip v={v} title={autoTip ?? "Profile used for this message"} />
              <span className="sid mono">no session</span>
              <button type="submit" className={`send${(draft.trim() || att.images.length) && !busy ? " ready" : ""}`} data-testid="create" aria-label="Send (Enter)" title="Send (Enter)" disabled={busy || (!draft.trim() && !att.images.length)}>{busy ? I.spin : I.send}</button>
              </span>
            </div>
          </div>
          {error && <p className="note err-c">{error}</p>}
        </form>
        <div className="below">
          <div className="cards">
            {CARDS.map((c) => <button key={c.t} type="button" className="card" onClick={() => send(c.prompt)}><span className={`ci ${c.tone}`}>{c.icon}</span><b>{c.t}</b><span>{c.d}</span></button>)}
          </div>
          {recent.length > 0 && (
            <div className="recent"><h3>Recent chats in {base(folder)}</h3>
              {recent.map((c) => <button key={c.id} type="button" onClick={() => onOpen(c)}>{I.chat}<span className="rt">{c.title || "Untitled"}</span>{c.branch && <span className="branch-tag">{I.branch}{c.branch}</span>}<span className="when">{ago(c.updatedAt)}</span></button>)}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
