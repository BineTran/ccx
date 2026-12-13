import { useState } from "react"
import { post } from "@/lib/api"
import { I } from "./icons"
import { modelName } from "./Message"
import { useOverlay, type MenuRow } from "./overlay"
import { MODELS } from "./Pane"
import { useProfileLabel } from "./prefs"
import type { AppState, ChatInfo } from "./types"

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
const OTHER = "\u0000other"
const CARDS = [
  { tone: "emerald", icon: I.test, t: "Chạy test", d: "Chạy bộ test của thư mục và báo lỗi", prompt: "Chạy test và báo kết quả" },
  { tone: "indigo", icon: I.review, t: "Review diff", d: "Đọc thay đổi chưa commit, chỉ ra bug", prompt: "Review diff hiện tại, chỉ ra bug nếu có" },
  { tone: "amber", icon: I.git, t: "Commit", d: "Viết commit message rồi commit", prompt: "Commit thay đổi hiện tại" },
  { tone: "rose", icon: I.doc, t: "Giải thích code", d: "Tóm tắt luồng chính kèm file:line", prompt: "Giải thích luồng chính của repo này kèm file:line" },
]

export function ago(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return "vừa xong"
  if (m < 60) return `${m} phút`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} giờ`
  return h < 48 ? "hôm qua" : `${Math.round(h / 24)} ngày`
}

interface Props {
  state: AppState
  menu: () => MenuRow[]
  onCreated: (c: ChatInfo) => void
  onOpen: (c: ChatInfo) => void
  openIds: Set<string>
}

// Empty pane of prototype v6: hero, highlighted composer (model / folder / profile picked before the
// first message), suggestion cards and recent chats of the folder. The first send creates the chat.
export function NewChat({ state, menu, onCreated, onOpen, openIds }: Props) {
  const label = useProfileLabel()
  const { menu: openMenu } = useOverlay()
  const folders = [...new Set([state.cwd, ...state.recentFolders].filter((f): f is string => !!f))]
  const [folder, setFolder] = useState(folders[0] ?? "")
  const [typing, setTyping] = useState(!folders.length)
  const [profile, setProfile] = useState("auto")
  const [model, setModel] = useState<string>("")
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = (raw = draft) => {
    const text = raw.trim()
    if (!text || busy) return
    if (!folder.trim()) { setError("Chọn thư mục trước."); setTyping(true); return }
    setBusy(true)
    post<ChatInfo>("/api/chats", { folder, profile, ...(model ? { model } : {}) })
      .then(async (c) => { await post(`/api/chats/${c.id}/messages`, { text }); onCreated({ ...c, live: true, busy: true }) })
      .catch((e) => { setError(String(e.message ?? e)); setBusy(false) })
  }
  const profMenu = (): MenuRow[] => [
    { header: "Profile cho pane này" },
    { label: "Tự động theo ngưỡng", icon: I.auto, checked: profile === "auto", testid: "pick-auto", onSelect: () => setProfile("auto") },
    "-",
    { header: "Ghim vào account" },
    ...state.profiles.map((p): MenuRow => ({ label: label(p.name), icon: I.pin, checked: profile === p.name, testid: `pick-${p.name}`, onSelect: () => setProfile(p.name) })),
  ]
  const at = (e: React.MouseEvent, dx = 0) => { const r = e.currentTarget.getBoundingClientRect(); return [r.left + dx, r.bottom + 4] as const }
  const recent = state.chats.filter((c) => c.folder === folder && !openIds.has(c.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4)
  const runOn = profile === "auto" ? <>chạy trên account tự động theo ngưỡng</> : <>chạy trên <b>{label(profile)}</b> (ghim)</>

  return (
    <section data-testid="new-chat" className="contents">
      <header className="ph">
        <div className="ttl"><b>Chat mới</b><span className="path-pill" title={folder || undefined}>{I.folder}<span>{folder ? short(folder) : "chưa chọn thư mục"}</span></span></div>
        <button type="button" className="chip" data-testid="profile" data-pop-trigger aria-haspopup="menu" title="Chọn profile cho pane này" onClick={(e) => openMenu(profMenu(), ...at(e))}>
          <span className="av">{profile === "auto" ? "A" : label(profile).slice(0, 1)}</span>{profile === "auto" ? "Tự động" : label(profile)}<span className="pm">· {profile === "auto" ? "theo ngưỡng" : "ghim"}</span>{I.down}
        </button>
        <span className="st"><span className="pdot" />rảnh</span>
        <button type="button" className="ibtn" data-testid="pane-menu" data-pop-trigger aria-label="Menu pane" aria-haspopup="menu"
          onClick={(e) => openMenu(menu(), ...at(e, e.currentTarget.offsetWidth - 240))}>{I.more}</button>
      </header>
      <div className="main empty">
        <div className="body">
          <div className="hero"><span className="hero-emblem" aria-hidden="true">cx</span><h2>Chat mới</h2>
            <p>trong <code>{folder ? short(folder) : "…"}</code> · {runOn}{model && <> · {modelName(model)}</>}</p></div>
        </div>
        <form className="cw" onSubmit={(e) => { e.preventDefault(); send() }}>
          <div className="chips" />
          <div className="composer hl">
            <textarea data-testid="composer" rows={2} aria-label="Tin nhắn" value={draft} autoFocus
              placeholder={`Bạn muốn làm gì trong ${folder ? base(folder) : "thư mục này"}?`}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
            <div className="cfoot">
              <label className="tipw" data-tip="Model cho lượt đầu. Đổi giữa chat vẫn giữ session.">{I.cpu}
                <select data-testid="model" aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
                  <option value="">Mặc định</option>
                  {MODELS.map((m) => <option key={m} value={m}>{modelName(m)}</option>)}
                </select>
              </label>
              <label className="tipw" data-tip="Thư mục làm việc. Đã gửi tin đầu thì không đổi được nữa.">{I.folder}
                {typing
                  ? <input data-testid="folder" className="mono" style={{ border: 0, background: "transparent", width: 220, fontSize: 12.5 }} autoFocus={!folders.length}
                      value={folder} placeholder="~/work/du-an" onChange={(e) => setFolder(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Escape" && folders.length) { e.preventDefault(); setTyping(false); setFolder(folders[0]) } }} />
                  : <select data-testid="folder" aria-label="Thư mục" value={folder}
                      onChange={(e) => { if (e.target.value === OTHER) { setTyping(true); setFolder("") } else setFolder(e.target.value) }}>
                      {folders.map((f) => <option key={f} value={f} title={f}>{base(f)}{f === state.cwd ? " (đang đứng)" : ""}</option>)}
                      <option value={OTHER}>Thư mục khác…</option>
                    </select>}
              </label>
              <span className="sid mono">chưa có session</span>
              <span className="grow" />
              <button type="submit" className={`send${draft.trim() && !busy ? " ready" : ""}`} data-testid="create" aria-label="Gửi (Enter)" title="Gửi (Enter)" disabled={busy || !draft.trim()}>{busy ? I.spin : I.send}</button>
            </div>
          </div>
          {error && <p className="note err-c">{error}</p>}
        </form>
        <div className="below">
          <div className="cards">
            {CARDS.map((c) => <button key={c.t} type="button" className="card" onClick={() => send(c.prompt)}><span className={`ci ${c.tone}`}>{c.icon}</span><b>{c.t}</b><span>{c.d}</span></button>)}
          </div>
          {recent.length > 0 && (
            <div className="recent"><h3>Chat gần đây trong {base(folder)}</h3>
              {recent.map((c) => <button key={c.id} type="button" onClick={() => onOpen(c)}>{I.chat}<span className="rt">{c.title || "Chưa đặt tên"}</span>{c.branch && <span className="branch-tag">{I.branch}{c.branch}</span>}<span className="when">{ago(c.updatedAt)}</span></button>)}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
