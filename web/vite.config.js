import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The built app is served by the dashboard agent's bridge (src/bridge.js) —
// everything must be bundled locally, no CDN (the offline demo depends on it).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The repo's assets/ (farm-aerial.png) is copied into dist/ at build time,
  // so the image ships without a duplicate copy living under web/.
  publicDir: '../assets',
  server: {
    // `vite dev` for UI work against a running dashboard agent: the browser
    // talks to Vite, Vite forwards /api (including the SSE stream) to the
    // bridge. The built app needs no proxy — the bridge serves it directly.
    proxy: {
      '/api': 'http://localhost:3000'
    }
  }
})
