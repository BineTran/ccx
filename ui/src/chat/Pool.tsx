import { useEffect, useState } from "react"
import { ChevronDown, ChevronUp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { post } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useProfileLabel } from "./prefs"
import type { AppState, UsageInfo } from "./types"

const tone = (pct: number | undefined, at: number) =>
  pct === undefined ? "bg-muted-foreground/30" : pct >= at ? "bg-destructive" : pct >= at * 0.75 ? "bg-warn" : "bg-ok"

function Bar({ pct, at, wide }: { pct?: number; at: number; wide?: boolean }) {
  return (
    <span className={cn("relative h-1.5 overflow-hidden rounded-full bg-muted", wide ? "w-full min-w-24" : "w-16")}>
      <span className={cn("absolute inset-y-0 left-0", tone(pct, at))} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
      <span className="absolute inset-y-0 w-px bg-foreground/50" style={{ left: `${at}%` }} />
    </span>
  )
}

const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : "—")

// Footer: 5-hour use per account. Click to open the pool: both windows, reset time, chats on each
// account, and the threshold at which automatic chats move.
export function Pool({ info, state, onSaved }: { info: UsageInfo | null; state: AppState; onSaved: () => void }) {
  const label = useProfileLabel()
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState("")
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (info) setAt(String(info.switchAt)) }, [info?.switchAt]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return null
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    post("/api/settings", { switchAt: Number(at) }).then(() => { setMsg("Đã lưu"); onSaved() }, (err) => setMsg(String(err.message ?? err)))
  }
  return (
    <footer className="border-t bg-sidebar text-[11px] text-muted-foreground">
      {open && (
        <div data-testid="pool-panel" className="border-b px-4 py-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-xs">
              <thead>
                <tr className="text-left text-[10px] tracking-wide text-muted-foreground uppercase">
                  <th className="py-1 pr-3 font-medium">Account</th>
                  <th className="py-1 pr-3 font-medium">5 giờ</th>
                  <th className="py-1 pr-3 font-medium">Reset</th>
                  <th className="py-1 pr-3 font-medium">7 ngày</th>
                  <th className="py-1 pr-3 font-medium">Chat</th>
                  <th className="py-1 font-medium">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {info.usage.map((u) => {
                  const chats = state.chats.filter((c) => c.profile === u.name)
                  const running = chats.filter((c) => c.busy).length
                  const email = state.profiles.find((p) => p.name === u.name)?.email
                  return (
                    <tr key={u.name} data-testid="pool-detail" className="border-t text-foreground">
                      <td className="py-1.5 pr-3"><span className="font-medium">{label(u.name)}</span>{email && label(u.name) === u.name && <span className="ml-2 text-muted-foreground">{email}</span>}</td>
                      <td className="py-1.5 pr-3"><span className="flex items-center gap-2"><Bar pct={u.fiveHour} at={info.switchAt} wide /><span className="w-9 tabular-nums">{u.fiveHour ?? "—"}%</span></span></td>
                      <td className="py-1.5 pr-3 tabular-nums text-muted-foreground">{clock(u.resetsAt)}</td>
                      <td className="py-1.5 pr-3"><span className="flex items-center gap-2"><Bar pct={u.sevenDay} at={90} wide /><span className="w-9 tabular-nums">{u.sevenDay ?? "—"}%</span></span></td>
                      <td className="py-1.5 pr-3 tabular-nums">{chats.length}{running ? <span className="text-warn"> · {running} đang chạy</span> : ""}</td>
                      <td className="py-1.5 text-muted-foreground">{u.state === "ok" ? ((u.sevenDay ?? 0) >= 90 ? "gần chạm 7 ngày — tự động bỏ qua" : "dùng được") : u.state}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <form onSubmit={save} className="mt-3 flex flex-wrap items-center gap-2 text-xs text-foreground">
            <label htmlFor="switch-at">Chat tự động chuyển account khi quota 5 giờ đạt</label>
            <Input id="switch-at" data-testid="switch-at" type="number" min={1} max={100} value={at} disabled={info.switchAtFixed}
              onChange={(e) => { setAt(e.target.value); setMsg(null) }} className="h-7 w-16 text-xs" />
            <span>%</span>
            <Button type="submit" size="sm" variant="outline" disabled={info.switchAtFixed || Number(at) === info.switchAt}>Lưu</Button>
            {info.switchAtFixed && <span className="text-muted-foreground">đang cố định bởi CCX_CHAT_SWITCH_AT</span>}
            {msg && <span data-testid="switch-msg" className="text-muted-foreground">{msg}</span>}
            <span className="ml-auto text-muted-foreground">Chat ghim profile không bao giờ tự chuyển. Account gần chạm giới hạn 7 ngày (≥ 90%) bị bỏ qua.</span>
          </form>
        </div>
      )}
      <button type="button" data-testid="pool" onClick={() => setOpen(!open)} aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-5 gap-y-1 px-4 py-1.5 text-left hover:bg-muted/50">
        <span>Quota 5 giờ · tự chuyển ở {info.switchAt}%</span>
        {info.usage.map((u) => (
          <span key={u.name} className="flex items-center gap-1.5" data-testid="pool-row">
            <span className="text-foreground">{label(u.name)}</span>
            <Bar pct={u.fiveHour} at={info.switchAt} />
            <span className="tabular-nums">{u.state === "ok" && u.fiveHour !== undefined ? `${u.fiveHour}%` : u.state}</span>
          </span>
        ))}
        <span className="ml-auto">{open ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}</span>
      </button>
    </footer>
  )
}
