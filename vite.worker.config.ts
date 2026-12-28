import { resolve } from 'path'
import { defineConfig } from 'vite'

/**
 * Separate build config for the programs that run outside the app's own process.
 *
 * - agent-worker runs in an Electron utility process and must be a standalone
 *   CJS file — it can't be merged into the main bundle because rollup would fold
 *   shared modules between entry points.
 * - agent-bridge is started by other apps. Their settings hold its path, so its
 *   name and place can't change.
 *
 * Build order:
 *   1. electron-vite builds main/preload/renderer into out/
 *   2. This config builds both into out/worker and clears stale chunks
 */
export default defineConfig({
  build: {
    outDir: 'out/worker',
    emptyOutDir: true,
    lib: {
      entry: {
        'agent-worker': resolve(__dirname, 'src/main/agents/agent-worker.ts'),
        'agent-bridge': resolve(__dirname, 'src/main/agents/agent-bridge.ts'),
      },
      formats: ['cjs'],
      fileName: (_format, name) => `${name}.cjs`,
    },
    rollupOptions: {
      external: [
        'electron',
        'better-sqlite3',
        // Externalize all bare imports (node_modules)
        /^[^./]/,
      ],
    },
    target: 'node20',
    minify: false,
    sourcemap: true,
  },
  resolve: {
    conditions: ['node'],
  },
})
