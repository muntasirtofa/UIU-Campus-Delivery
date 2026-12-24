import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: process.env.VITE_BASE || '/', // a folder on GitHub Pages
  plugins: [react(), tailwindcss(), {
    name: 'preview-is-not-installable', // there is no app to install without a server
    transformIndexHtml: html => (process.env.VITE_PREVIEW === '1' ? html.replace(/.*rel="manifest".*\n/, '') : html),
  }],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173, strictPort: true, proxy: { '/api': { target: 'http://127.0.0.1:8000', ws: true } } },
  build: { chunkSizeWarningLimit: 1100 },
})
