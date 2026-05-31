import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

function copyPromptBuiltinPlugin() {
  return {
    name: 'copy-prompt-builtin',
    apply: 'build' as const,
    closeBundle() {
      const src = resolve(__dirname, 'main/prompts/builtin')
      const dest = resolve(__dirname, 'dist/main/prompts-builtin')
      if (!existsSync(src)) return
      mkdirSync(dest, { recursive: true })
      cpSync(src, dest, { recursive: true })
    },
  }
}

function copySkillBuiltinPlugin() {
  return {
    name: 'copy-skill-builtin',
    apply: 'build' as const,
    closeBundle() {
      const src = resolve(__dirname, 'main/skills/builtin')
      const dest = resolve(__dirname, 'dist/main/skills-builtin')
      if (!existsSync(src)) return
      mkdirSync(dest, { recursive: true })
      cpSync(src, dest, { recursive: true })
    },
  }
}

const rendererDevPort = Number.parseInt(
  process.env['PARNASSUS_RENDERER_PORT'] ?? '5174',
  10,
)

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), copyPromptBuiltinPlugin(), copySkillBuiltinPlugin()],
    build: {
      outDir: 'dist/main',
      rollupOptions: {
        input: { index: resolve(__dirname, 'main/index.ts') },
      },
    },
    resolve: {
      alias: { '@shared': resolve(__dirname, 'shared') },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'dist/preload',
      rollupOptions: {
        input: { index: resolve(__dirname, 'preload/index.ts') },
      },
    },
    resolve: {
      alias: { '@shared': resolve(__dirname, 'shared') },
    },
  },
  renderer: {
    root: resolve(__dirname, 'renderer'),
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: Number.isFinite(rendererDevPort) ? rendererDevPort : 5174,
      strictPort: false,
    },
    build: {
      outDir: resolve(__dirname, 'dist/renderer'),
      rollupOptions: {
        input: resolve(__dirname, 'renderer/index.html'),
      },
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, 'renderer/src'),
        '@shared': resolve(__dirname, 'shared'),
      },
    },
  },
})
