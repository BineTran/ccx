import { useEffect, useState } from "react"
import { api } from "@/lib/api"

interface ProfileInfo { name: string; email: string | null; isMain: boolean }

export function App() {
  const [profiles, setProfiles] = useState<ProfileInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api<{ profiles: ProfileInfo[] }>("/api/state").then((s) => setProfiles(s.profiles), (e) => setError(String(e)))
  }, [])
  return (
    <main className="flex min-h-svh flex-col gap-4 p-6 text-sm">
      <h1 className="font-heading text-lg font-medium">ccx chat</h1>
      {error && <p className="text-destructive">{error}</p>}
      {!profiles && !error && <p className="text-muted-foreground">Đang tải…</p>}
      {profiles && (
        <ul data-testid="profiles" className="flex flex-col gap-1">
          {profiles.map((p) => (
            <li key={p.name} className="flex gap-2">
              <span className="font-medium">{p.name}</span>
              <span className="text-muted-foreground">{p.email ?? "—"}</span>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

export default App
