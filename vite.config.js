import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  assetsInclude: ['**/*.glb', '**/*.bin'],
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
})
