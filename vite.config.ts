import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// `--mode xora` builds the Xora file explorer from the same sources.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: mode === 'xora' ? { outDir: 'dist-xora', rollupOptions: { input: 'xora.html' } } : {},
}))
