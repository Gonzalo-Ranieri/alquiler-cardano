import { defineConfig, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
//
// Vitest reads the `test` block from this same file — Vite ignores it. The
// block is cast because Vite's own config type does not know about it.
export default defineConfig({
  plugins: [react()],
  test: {
    // The views are React components: they need a DOM.
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['./src/test/setup.ts'],
  },
} as UserConfig)
