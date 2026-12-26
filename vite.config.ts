import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
const build = process.env.GITHUB_SHA || 'dev'
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'edition',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ build, rules: 1 }),
        })
      },
    },
  ],
  base: process.env.VITE_BASE_PATH || '/',
  worker: { format: 'es' },
  build: { outDir: 'dist', sourcemap: false },
  define: { 'import.meta.env.BUILD_ID': JSON.stringify(build) },
})
