import { defineConfig, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

// https://vite.dev/config/
//
// Vitest reads the `test` block from this same file — Vite ignores it. The
// block is cast because Vite's own config type does not know about it.
export default defineConfig({
  plugins: [
    react(),
    // Part of MeshJS's dependency tree (bip39 → pbkdf2 → readable-stream)
    // is written for Node: it reads `Buffer`, `global`, `process`, `events`
    // and `stream`. Without these the app is a blank page in the browser.
    nodePolyfills(),
  ],
  resolve: {
    // The off-chain package is a local dependency with a node_modules of its
    // own: without this the browser bundle carries two copies of MeshJS.
    // `@meshsdk/wallet` is left alone — `@meshsdk/react` needs the beta it
    // ships with.
    dedupe: [
      '@meshsdk/core',
      '@meshsdk/common',
      '@meshsdk/core-cst',
      '@meshsdk/provider',
      '@meshsdk/transaction',
    ],
  },
  test: {
    // The views are React components: they need a DOM.
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['./src/test/setup.ts'],
  },
} as UserConfig)
