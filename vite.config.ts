import {tanstackStart} from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
export default defineConfig({
  plugins: [tanstackStart(), react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/live': {target: 'ws://localhost:3000', ws: true},
    },
  },
})
