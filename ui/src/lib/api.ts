// The token arrives in the URL hash (never sent to the server or logged), then lives in sessionStorage.
function token(): string {
  const m = location.hash.match(/t=([\w-]+)/)
  if (m) {
    try { sessionStorage.setItem("ccx-token", m[1]) } catch { /* private mode */ }
    history.replaceState(null, "", location.pathname)
    return m[1]
  }
  try { return sessionStorage.getItem("ccx-token") ?? "" } catch { return "" }
}

const TOKEN = token()

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", "x-ccx-token": TOKEN, ...init.headers } })
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  return res.json() as Promise<T>
}
