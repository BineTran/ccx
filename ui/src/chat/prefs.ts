import { useSyncExternalStore } from "react"

export const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d } catch { return d } }
export const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* ignore */ } }

// Unsent composer text per chat, read by the top bar's "Send to all panes".
export const drafts = new Map<string, string>()

// "Hide accounts" (top bar eye): hides account names, emails and quota everywhere (quota bar, sidebar,
// pane pills, message lines) so a screen share shows no account. The menus that pick an account still list
// them. Key kept from the old quota-bar-only toggle, so the saved choice carries over (true = shown).
const SHOW_KEY = "ccx-show-quota"
let shown = read(SHOW_KEY, true)
const subs = new Set<() => void>()
export const setAccountsShown = (v: boolean) => { shown = v; write(SHOW_KEY, v); subs.forEach((f) => f()) }
export const useAccountsShown = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => shown)
export const HIDDEN = "•••"
// Account name as it may be shown now.
export const useAcct = () => { const on = useAccountsShown(); return (name?: string) => (on ? name ?? "" : HIDDEN) }
