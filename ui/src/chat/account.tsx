import { I } from "./icons"
import { useOverlay, type MenuRow } from "./overlay"
import { useAccountsShown } from "./prefs"

// One rule for how an account shows everywhere (sidebar pill, pane account pill, hero, composer chip):
// pinned = indigo "●", auto = emerald "⚡", amber once the account's 5-hour quota reached the switch threshold.
export type Quota = Record<string, number | undefined>
export type Tone = "emerald" | "indigo" | "amber"
export interface AccountView { mode: "Auto" | "Pinned"; mark: string; name: string; pct?: number; tone: Tone }

export function accountView(pinned: boolean, name: string, quota: Quota, switchAt: number): AccountView {
  const pct = quota[name] === undefined ? undefined : Math.round(quota[name]!)
  const tone: Tone = pct !== undefined && pct >= switchAt ? "amber" : pinned ? "indigo" : "emerald"
  return { mode: pinned ? "Pinned" : "Auto", mark: pinned ? "●" : "⚡", name, pct, tone }
}

// The account an auto chat would start on: same choice as the server's autoPick (lowest 5-hour use under
// the threshold), so it is a prediction until the chat exists. Falls back to the default profile.
export function predictAuto(profiles: string[], quota: Quota, switchAt: number, fallback: string): string {
  const ok = profiles.filter((p) => quota[p] !== undefined && quota[p]! < switchAt).sort((a, b) => quota[a]! - quota[b]!)
  return ok[0] ?? fallback
}

const pctTxt = (n?: number) => (n === undefined ? "" : `${n}%`)

// Account pill of the pane header: avatar · Auto|Pinned → resolved account · quota · chevron.
// Accounts hidden: only Auto / Pinned, still a button that opens the account menu.
export function AccountPill({ v, testid, onClick }: { v: AccountView; testid: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  const shown = useAccountsShown()
  if (!shown) return (
    <button type="button" className="account-pill" data-testid={testid} data-pop-trigger aria-haspopup="menu" title="Switch mode / profile for this pane (accounts hidden)" onClick={onClick}>
      <span className="account-mode-tag">{v.mode}</span>{I.down}
    </button>
  )
  return (
    <button type="button" className="account-pill" data-testid={testid} data-pop-trigger aria-haspopup="menu" title="Switch mode / profile for this pane" onClick={onClick}>
      <span className={`av${v.mode === "Auto" ? " auto" : ""}`}>{v.name.slice(0, 1)}</span>
      <span className="account-mode-tag">{v.mode}</span>
      <span className="account-arrow">→</span>
      <span className={`account-resolved-badge ${v.tone}`}>{v.name}</span>
      {v.pct !== undefined && <span className="account-quota-mini">{pctTxt(v.pct)}</span>}
      {I.down}
    </button>
  )
}

export function ProfileChip({ v, title }: { v: AccountView; title?: string }) {
  const shown = useAccountsShown()
  return <span className={`profile-chip-inline p-${shown ? v.tone : v.mode === "Auto" ? "emerald" : "indigo"}`} data-testid="profile-inline" title={shown ? title : undefined}>
    {v.mark} {shown ? <>{v.name}{v.pct !== undefined ? ` · ${v.pct}%` : ""}</> : v.mode}</span>
}

// Menu rows: "Auto routing" then one pinned row per profile, each with its 5-hour quota.
export function accountRows(o: { pinned: boolean; current: string; autoTo: string; profiles: string[]; quota: Quota; pick: (p: string) => void }): MenuRow[] {
  const q = (p: string) => (o.quota[p] !== undefined ? <span className="q">{Math.round(o.quota[p]!)}%</span> : undefined)
  return [
    { header: "Auto routing" },
    { label: `⚡ Auto (→ ${o.autoTo})`, checked: !o.pinned, testid: "pick-auto", extra: q(o.autoTo), onSelect: () => o.pick("auto") },
    { header: "Pin profile for this chat" },
    ...o.profiles.map((p): MenuRow => ({ label: `● ${p} (pinned)`, checked: o.pinned && o.current === p, testid: `pick-${p}`, extra: q(p), onSelect: () => o.pick(p) })),
  ]
}

// Reasoning effort (claude --effort). "default" = no flag, the model's own default.
export const EFFORTS: [string, string, string][] = [
  ["default", "Default", "Model default"],
  ["low", "Low", "Fastest"],
  ["medium", "Medium", "Balanced"],
  ["high", "High", "Deep reasoning"],
  ["xhigh", "XHigh", "Deeper reasoning"],
  ["max", "Max", "Max budget"],
]

export function EffortPick({ value, disabled, onPick }: { value?: string; disabled?: boolean; onPick: (v: string) => void }) {
  const { menu } = useOverlay()
  const cur = value || "default"
  const name = EFFORTS.find((e) => e[0] === cur)?.[1] ?? cur
  const tip = disabled ? "Running. Change effort when this turn ends (or stop it)." : "Reasoning effort for the next turn. Changing it mid-chat keeps the session."
  return (
    <button type="button" className="effort-btn" data-testid="effort" data-pop-trigger aria-haspopup="menu" disabled={disabled} title={tip}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        menu([{ header: "Reasoning effort" }, ...EFFORTS.map(([v, l, d]): MenuRow => ({ label: l, checked: v === cur, testid: "effort-opt", extra: <span className="desc">{d}</span>, onSelect: () => onPick(v) }))], r.left, r.top - 8 - 260)
      }}>
      <span className="effort-bars" data-level={cur} aria-hidden="true"><span /><span /><span /><span /></span>
      <span>Effort: {name}</span>{I.down}
    </button>
  )
}
