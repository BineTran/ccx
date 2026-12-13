import { createContext, useContext } from "react"

export const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d } catch { return d } }
export const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* ignore */ } }

// Eye toggle: with names hidden every profile shows as "Account N" (stable order of the profile list).
export const NamesCtx = createContext<(profile: string) => string>((p) => p)
export const useProfileLabel = () => useContext(NamesCtx)

// Unsent composer text per chat, read by the top bar's "Gửi cho mọi pane".
export const drafts = new Map<string, string>()
