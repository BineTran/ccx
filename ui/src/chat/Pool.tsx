import { useEffect, useState } from "react"
import { post } from "@/lib/api"
import { I } from "./icons"
import { useProfileLabel } from "./prefs"
import type { AppState, UsageInfo, UsageRow } from "./types"

// Pool: the quota status bar under the workspace, and the 330px `.pool` drawer with one `.acc`
// card per account (5h bar with threshold mark, 7-day bar, reset time, chats on it) and the threshold slider.
// Differs from the prototype on purpose: no "Giả lập" buttons, plan label = shortened email (+ "main").
const level = (q: number | undefined, at: number) => (q === undefined ? "" : q >= 100 ? "err" : q >= at ? "warn" : "ok")
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : "—")
const pct = (u: UsageRow, k: "fiveHour" | "sevenDay") => (u.state === "ok" && u[k] !== undefined ? `${Math.round(u[k]!)}%` : u.state)

// Full-width status bar (redesign `.statusbar`): one quota pill per account, the focused pane's account outlined.
export function PoolBar({ info, active, onOpen }: { info: UsageInfo | null; active?: string; onOpen: () => void }) {
  const label = useProfileLabel()
  if (!info) return null
  return (
    <button type="button" className="statusbar" data-testid="pool" aria-label="Mở pool account" onClick={onOpen}>
      <span className="quota-pool">
        {info.usage.map((u) => {
          const locked = u.state !== "ok" || (u.fiveHour ?? 0) >= 100
          const fill = locked ? "locked" : (u.fiveHour ?? 0) >= info.switchAt ? "mid" : "ok"
          return (
            <span key={u.name} className={`quota-pill${u.name === active ? " active-acc" : ""}`} data-testid="pool-row">
              <span className="quota-name">{label(u.name)}</span>
              <span className="quota-bar-track"><i className={`quota-bar-fill ${fill}`} style={{ width: `${Math.min(100, u.fiveHour ?? 0)}%` }} /></span>
              <span className={`quota-val${locked ? " locked" : ""}`}>{pct(u, "fiveHour")}</span>
            </span>
          )
        })}
      </span>
      <span className="threshold-pill">{I.swap}Ngưỡng chuyển <strong>{info.switchAt}%</strong></span>
    </button>
  )
}

export function PoolDrawer({ info, state, onClose, onSaved }: { info: UsageInfo | null; state: AppState; onClose: () => void; onSaved: () => void }) {
  const label = useProfileLabel()
  const [draft, setDraft] = useState(info?.switchAt ?? 90)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (info) setDraft(info.switchAt) }, [info?.switchAt]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return null
  const save = () => post("/api/settings", { switchAt: draft }).then(() => { setMsg("Đã lưu"); onSaved() }, (e) => setMsg(String(e.message ?? e)))
  return (
    <aside className="pool" data-testid="pool-panel" aria-label="Pool account">
      <div className="poh"><b>Pool account</b><button type="button" className="ibtn" aria-label="Đóng pool" onClick={onClose}>{I.x}</button></div>
      <div className="pbody">
        {info.usage.map((u) => {
          const p = state.profiles.find((x) => x.name === u.name)
          const lv = level(u.fiveHour, draft)
          const pill = u.state !== "ok" ? ["err", u.state] : { ok: ["ok", "sẵn sàng"], warn: ["warn", "qua ngưỡng"], err: ["err", "hết quota"], "": ["", "chưa rõ"] }[lv]!
          const mine = state.chats.filter((c) => c.profile === u.name)
          return (
            <div key={u.name} className="acc" data-testid="pool-detail">
              <div className="ah"><span className="av">{label(u.name).slice(0, 1)}</span><b>{label(u.name)}</b>
                <span className="plan" title={p?.email ?? undefined}>{[p?.isMain && "main", p?.email?.split("@")[0]].filter(Boolean).join(" · ")}</span>
                <span className={`pill ${pill[0]}`}>{pill[1]}</span></div>
              <div className="ab">
                <div className="row"><span>5 giờ · reset {clock(u.resetsAt)}</span><b>{pct(u, "fiveHour")}</b></div>
                <div className="bar"><i className={lv} style={{ width: `${Math.min(100, u.fiveHour ?? 0)}%` }} /><span className="mk" style={{ left: `calc(${draft}% - 1px)` }} title={`Ngưỡng ${draft}%`} /></div>
                <div className="row"><span>7 ngày</span><b>{pct(u, "sevenDay")}</b></div>
                <div className="bar"><i className={(u.sevenDay ?? 0) >= 90 ? "warn" : ""} style={{ width: `${Math.min(100, u.sevenDay ?? 0)}%` }} /></div>
                {mine.length
                  ? <ul>{mine.slice(0, 4).map((c) => <li key={c.id}>{I.chat}{c.title || "Chưa đặt tên"}</li>)}</ul>
                  : <span className="row">Chưa có chat nào dùng account này.</span>}
              </div>
            </div>
          )
        })}
      </div>
      <div className="thbox">
        <label htmlFor="th">Ngưỡng tự chuyển account <b>{draft}%{draft !== info.switchAt ? " (chưa lưu)" : ""}</b></label>
        <input type="range" id="th" data-testid="switch-at" min={50} max={100} step={5} value={draft} disabled={info.switchAtFixed}
          title={info.switchAtFixed ? "Đang cố định bởi biến môi trường CCX_CHAT_SWITCH_AT" : undefined}
          onChange={(e) => { setDraft(Number(e.target.value)); setMsg(null) }} />
        <div className="row"><span>{info.switchAtFixed ? "Đang cố định bởi CCX_CHAT_SWITCH_AT." : "Account đạt ngưỡng quota 5 giờ thì chat ở chế độ tự động chuyển sang account kế tiếp, cùng session."}{msg && <> <b data-testid="switch-msg">{msg}</b></>}</span>
          <button type="button" className="btn sm primary" data-testid="switch-save" disabled={info.switchAtFixed || draft === info.switchAt} onClick={save}>Lưu</button></div>
      </div>
    </aside>
  )
}
