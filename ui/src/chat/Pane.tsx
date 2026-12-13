import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { post } from "@/lib/api"
import { I } from "./icons"
import { Messages, modelName } from "./Message"
import { useOverlay, type MenuRow } from "./overlay"
import { drafts, useProfileLabel } from "./prefs"
import { STATUS, statusOf } from "./status"
import { storeOf } from "./store"
import type { ChatInfo, ProfileInfo } from "./types"

const short = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")
const base = (p: string) => p.split("/").filter(Boolean).at(-1) ?? p
export const MODELS = ["opus", "sonnet", "haiku"] as const
const SUGGEST = ["Chạy test", "Review diff hiện tại", "Commit thay đổi", "Tóm tắt việc đã làm"]

interface Props {
  chat: ChatInfo
  profiles: ProfileInfo[]
  quota: Record<string, number | undefined> // 5h usage % per profile, for the profile menu
  menu: () => MenuRow[] // shared pane menu (⋯ and right click)
  renaming: boolean
  setRenaming: (v: boolean) => void
  onChanged: () => void // reload the chat list after a server-side change
}

// One chat pane in the DOM of prototype v6: header `.ph`, `.body` messages, composer `.cw`.
// Rendered inside App's `.pane` element; `display: contents` keeps that flex column.
export function Pane({ chat, profiles, quota, menu, renaming, setRenaming, onChanged }: Props) {
  const label = useProfileLabel()
  const { menu: openMenu, toast } = useOverlay()
  const store = storeOf(chat.id)
  const s = useSyncExternalStore(store.subscribe, store.get)
  const [draft, setDraft] = useState("")
  useEffect(() => { drafts.set(chat.id, draft) }, [chat.id, draft])
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [s.items])

  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e) => setError(String(e.message ?? e)))
  const send = (raw = draft) => {
    const text = raw.trim()
    if (!text || s.busy) return
    if (raw === draft) setDraft("")
    stick.current = true
    run(post(`/api/chats/${chat.id}/messages`, { text }))
  }
  const stop = () => run(post(`/api/chats/${chat.id}/interrupt`))
  const answer = (requestId: string, allow: boolean, always?: boolean) => run(post(`/api/chats/${chat.id}/permission`, { requestId, allow, always }))
  const setProfile = (profile: string) => {
    if (profile === (chat.pinned ? chat.profile : "auto")) return
    run(post(`/api/chats/${chat.id}/profile`, { profile }).then(() => {
      onChanged()
      if (profile === "auto") toast("Pane chuyển sang tự động. ccx chọn account theo ngưỡng từ lượt kế tiếp.")
    }))
  }
  const setModel = (model: string) => run(post(`/api/chats/${chat.id}/model`, { model }).then(() => { onChanged(); toast(`Lượt kế tiếp chạy bằng ${modelName(model)}.`) }))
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
  const profMenu = (): MenuRow[] => [
    { header: "Profile cho pane này" },
    { label: "Tự động theo ngưỡng", icon: I.auto, checked: !chat.pinned, testid: "pick-auto", onSelect: () => setProfile("auto") },
    "-",
    { header: "Ghim vào account" },
    ...profiles.map((p): MenuRow => ({
      label: label(p.name), icon: I.pin, checked: chat.pinned && chat.profile === p.name, testid: `pick-${p.name}`,
      extra: quota[p.name] !== undefined ? <span className="q">{Math.round(quota[p.name]!)}%</span> : undefined,
      onSelect: () => setProfile(p.name),
    })),
  ]
  const mTip = s.busy ? "Đang chạy. Đổi model được khi lượt này xong (hoặc bấm dừng)." : "Model cho lượt kế tiếp. Đổi giữa chat vẫn giữ session."
  const fTip = sessionId ? "Chat đã có session. --resume gắn với thư mục gốc, nên muốn đổi thư mục thì mở chat mới." : "Thư mục làm việc của chat này"

  return (
    <section data-testid="pane" className="contents" onKeyDown={(e) => { if (e.key === "Escape" && s.busy && !renaming) { e.preventDefault(); stop() } }}>
      <header className="ph">
        <span className={`dot ${cls}`} />
        <div className="ttl">
          {renaming
            ? <input className="ren" autoFocus defaultValue={chat.title} maxLength={80} aria-label="Tên chat" data-testid="rename"
                onFocus={(e) => e.currentTarget.select()} onBlur={(e) => rename(e.currentTarget.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); rename(e.currentTarget.value) } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); rename(null) } }} />
            : <b onDoubleClick={() => setRenaming(true)} title="Bấm đúp để đổi tên">{chat.title}</b>}
          <span className="sub mono" title={chat.folder}>{short(chat.folder)}</span>
        </div>
        <button type="button" className="chip" data-testid="profile-chip" data-pop-trigger aria-haspopup="menu" title="Chọn profile cho pane này"
          onClick={(e) => openMenu(profMenu(), ...at(e))}>
          <span className="av">{label(acct).slice(0, 1)}</span>{label(acct)}<span className="pm">· {chat.pinned ? "ghim" : "tự động"}</span>{I.down}
        </button>
        {(s.model || chat.model) && <span className="mtag" data-testid="model-tag" title="Model đang dùng">{modelName(s.model ?? chat.model)}</span>}
        <span className={`st ${cls}`} data-testid="status">{stIcon}{txt}{st === "done" && s.durationMs ? ` · ${Math.max(1, Math.round(s.durationMs / 1000))}s` : ""}</span>
        <button type="button" className="ibtn" data-testid="pane-menu" data-pop-trigger aria-label="Menu pane" aria-haspopup="menu"
          onClick={(e) => openMenu(menu(), ...at(e, e.currentTarget.offsetWidth - 240))}>{I.more}</button>
      </header>
      <div className="main">
        <div ref={scroller} className="body" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
          {s.items.length === 0 && <p className="note">Gõ tin nhắn để bắt đầu. Claude chạy trong <code>{short(chat.folder)}</code> với profile {label(chat.profile)}.</p>}
          <Messages items={s.items} busy={s.busy} profile={acct} model={s.model ?? chat.model} pinned={chat.pinned} onAnswer={answer} onToAuto={() => setProfile("auto")} />
        </div>
        <form className="cw" onSubmit={(e) => { e.preventDefault(); send() }}>
          <div className="chips">
            {s.items.length > 0 && !s.busy && SUGGEST.map((t) => <button key={t} type="button" className="sg" onClick={() => send(t)}>{t}</button>)}
          </div>
          <div className="composer">
            <textarea data-testid="composer" rows={2} aria-label="Tin nhắn" value={draft}
              placeholder={s.busy ? "Đang chạy… gõ trước, gửi khi xong" : "Nhắn tiếp… Enter gửi, Shift+Enter xuống dòng"}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
            <div className="cfoot">
              <label className={`tipw${s.busy ? " lock" : ""}`} data-tip={mTip}>{I.cpu}
                <select data-testid="model" aria-label="Model" disabled={s.busy} value={curModel} onChange={(e) => setModel(e.target.value)}>
                  {!curModel && <option value="">Mặc định</option>}
                  {MODELS.map((m) => <option key={m} value={m}>{modelName(m)}</option>)}
                </select>
              </label>
              <label className="tipw lock" data-tip={fTip}>{I.folder}
                <select aria-label="Thư mục" disabled value={chat.folder}><option value={chat.folder}>{base(chat.folder)}</option></select>
              </label>
              <span className="sid mono" data-testid="session">{sessionId ? `session ${sessionId.slice(0, 8)}` : "chưa có session"}</span>
              <span className="grow" />
              {s.busy
                ? <button type="button" className="send stop" data-testid="stop" aria-label="Dừng (Esc)" title="Dừng (Esc)" onClick={stop}>{I.stop}</button>
                : <button type="submit" className="send" data-testid="send" aria-label="Gửi (Enter)" title="Gửi (Enter)" disabled={!draft.trim()}>{I.send}</button>}
            </div>
          </div>
          {error && <p className="note err-c">{error}</p>}
        </form>
      </div>
    </section>
  )
}
