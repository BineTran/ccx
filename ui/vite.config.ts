import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// Built into ../dist/ui and served by `ccx chat`. In `npm run dev`, /api goes to a running
// `ccx chat --no-open --port 4317` (set CCX_CHAT_PORT to change it).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    outDir: resolve(import.meta.dirname, "../dist/ui"),
    emptyOutDir: true,
  },
  server: {
    proxy: { "/api": `http://127.0.0.1:${process.env.CCX_CHAT_PORT ?? 4317}` },
  },
})
