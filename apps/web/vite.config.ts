import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Le front appelle l'API sous /api ; en développement Vite relaie vers l'API NestJS.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
})
