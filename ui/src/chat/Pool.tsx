import { useEffect, useState } from "react"
import { post } from "@/lib/api"
import { I } from "./icons"
import type { AppState, UsageInfo, UsageRow } from "./types"

// Pool: the quota status bar under the workspace, and the 330px `.pool` drawer with one `.acc`
// card per account (5h bar with threshold mark, 7-day bar, reset time, chats on it) and the threshold slider.
// Differs from the prototype on purpose: no simulate buttons, plan label = shortened email (+ "main").
const level = (q: number | undefined, at: number) => (q === undefined ? "" : q >= 100 ? "err" : q >= at ? "warn" : "ok")
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "—")
const pct = (u: UsageRow, k: "fiveHour" | "sevenDay") => (u.state === "ok" && u[k] !== undefined ? `${Math.round(u[k]!)}%` : u.state)

// Full-width status bar (redesign `.statusbar`): one quota pill per account, the focused pane's account outlined + "active".
export function PoolBar({ info, active, onOpen }: { info: UsageInfo | null; active?: string; onOpen: () => void }) {
  if (!info) return null
  return (
    <button type="button" className="statusbar" data-testid="pool" aria-label="Open account pool" onClick={onOpen}>
      <span className="quota-pool">
        {info.usage.map((u) => {
          const locked = u.state !== "ok" || (u.fiveHour ?? 0) >= 100
          const fill = locked ? "locked" : (u.fiveHour ?? 0) >= info.switchAt ? "mid" : "ok"
          return (
            <span key={u.name} className={`quota-pill${u.name === active ? " active-acc" : ""}`} data-testid="pool-row">
              <span className="quota-name">{u.name}</span>{u.name === active && <span className="using-tag" data-testid="using-tag">active</span>}
              <span className="quota-bar-track"><i className={`quota-bar-fill ${fill}`} style={{ width: `${Math.min(100, u.fiveHour ?? 0)}%` }} /></span>
              <span className={`quota-val${locked ? " locked" : ""}`}>{pct(u, "fiveHour")}</span>
            </span>
          )
        })}
      </span>
      <span className="threshold-pill">{I.swap}Switch threshold <strong>{info.switchAt}%</strong></span>
    </button>
  )
}

export function PoolDrawer({ info, state, onClose, onSaved }: { info: UsageInfo | null; state: AppState; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState(info?.switchAt ?? 90)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (info) setDraft(info.switchAt) }, [info?.switchAt]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return null
  const save = () => post("/api/settings", { switchAt: draft }).then(() => { setMsg("Saved"); onSaved() }, (e) => setMsg(String(e.message ?? e)))
  return (
    <aside className="pool" data-testid="pool-panel" aria-label="Account pool">
      <div className="poh"><b>Account pool</b><button type="button" className="ibtn" aria-label="Close pool" onClick={onClose}>{I.x}</button></div>
      <div className="pbody">
        {info.usage.map((u) => {
          const p = state.profiles.find((x) => x.name === u.name)
          const lv = level(u.fiveHour, draft)
          const pill = u.state !== "ok" ? ["err", u.state] : { ok: ["ok", "ready"], warn: ["warn", "over threshold"], err: ["err", "out of quota"], "": ["", "unknown"] }[lv]!
          const mine = state.chats.filter((c) => c.profile === u.name)
          return (
            <div key={u.name} className="acc" data-testid="pool-detail">
              <div className="ah"><span className="av">{u.name.slice(0, 1)}</span><b>{u.name}</b>
                <span className="plan" title={p?.email ?? undefined}>{[p?.isMain && "main", p?.email?.split("@")[0]].filter(Boolean).join(" · ")}</span>
                <span className={`pill ${pill[0]}`}>{pill[1]}</span></div>
              <div className="ab">
                <div className="row"><span>5 hours · resets {clock(u.resetsAt)}</span><b>{pct(u, "fiveHour")}</b></div>
                <div className="bar"><i className={lv} style={{ width: `${Math.min(100, u.fiveHour ?? 0)}%` }} /><span className="mk" style={{ left: `calc(${draft}% - 1px)` }} title={`Threshold ${draft}%`} /></div>
                <div className="row"><span>7 days</span><b>{pct(u, "sevenDay")}</b></div>
                <div className="bar"><i className={(u.sevenDay ?? 0) >= 90 ? "warn" : ""} style={{ width: `${Math.min(100, u.sevenDay ?? 0)}%` }} /></div>
                {mine.length
                  ? <ul>{mine.slice(0, 4).map((c) => <li key={c.id}>{I.chat}{c.title || "Untitled"}</li>)}</ul>
                  : <span className="row">No chat uses this account yet.</span>}
              </div>
            </div>
          )
        })}
      </div>
      <div className="thbox">
        <label htmlFor="th">Auto-switch threshold <b>{draft}%{draft !== info.switchAt ? " (not saved)" : ""}</b></label>
        <input type="range" id="th" data-testid="switch-at" min={50} max={100} step={5} value={draft} disabled={info.switchAtFixed}
          title={info.switchAtFixed ? "Fixed by the CCX_CHAT_SWITCH_AT environment variable" : undefined}
          onChange={(e) => { setDraft(Number(e.target.value)); setMsg(null) }} />
        <div className="row"><span>{info.switchAtFixed ? "Fixed by CCX_CHAT_SWITCH_AT." : "When an account reaches this 5-hour quota, Auto chats move to the next account, same session."}{msg && <> <b data-testid="switch-msg">{msg}</b></>}</span>
          <button type="button" className="btn sm primary" data-testid="switch-save" disabled={info.switchAtFixed || draft === info.switchAt} onClick={save}>Save</button></div>
      </div>
    </aside>
  )
}
