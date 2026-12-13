import { cn } from "@/lib/utils"
import { useProfileLabel } from "./prefs"
import type { UsageInfo } from "./types"

// Footer: 5-hour use per account, with the switch threshold marked.
export function Pool({ info }: { info: UsageInfo | null }) {
  const label = useProfileLabel()
  if (!info) return null
  return (
    <footer data-testid="pool" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t px-4 py-1.5 text-[11px] text-muted-foreground">
      <span>Quota 5 giờ · tự chuyển ở {info.switchAt}%</span>
      {info.usage.map((u) => {
        const pct = u.fiveHour
        const tone = pct === undefined ? "bg-muted" : pct >= info.switchAt ? "bg-destructive" : pct >= info.switchAt * 0.75 ? "bg-amber-500" : "bg-emerald-500"
        return (
          <span key={u.name} className="flex items-center gap-1.5" data-testid="pool-row" title={u.state === "ok" ? `7 ngày: ${u.sevenDay ?? "?"}%` : u.state}>
            <span className="text-foreground">{label(u.name)}</span>
            <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-muted">
              <span className={cn("absolute inset-y-0 left-0", tone)} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
              <span className="absolute inset-y-0 w-px bg-foreground/50" style={{ left: `${info.switchAt}%` }} />
            </span>
            <span className="tabular-nums">{u.state === "ok" && pct !== undefined ? `${pct}%` : u.state}</span>
          </span>
        )
      })}
    </footer>
  )
}
