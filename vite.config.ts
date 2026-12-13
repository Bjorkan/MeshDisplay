import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [tanstackStart(), react()],
  server: { port: 5173, proxy: {
    '/api': 'http://localhost:3000',
    '/live': { target: 'ws://localhost:3000', ws: true },
  }},
})
