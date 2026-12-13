// The token arrives in the URL hash (never sent to the server or logged), then lives in sessionStorage.
function readToken(): string {
  const m = location.hash.match(/t=([\w-]+)/)
  if (m) {
    try { sessionStorage.setItem("ccx-token", m[1]) } catch { /* private mode */ }
    history.replaceState(null, "", location.pathname)
    return m[1]
  }
  try { return sessionStorage.getItem("ccx-token") ?? "" } catch { return "" }
}

export const TOKEN = readToken()

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", "x-ccx-token": TOKEN, ...init.headers } })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`)
  return body as T
}

export const post = <T,>(path: string, data?: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(data ?? {}) })
