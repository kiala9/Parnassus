import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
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

// WSL2: Windows Hyper-V reserves dynamic TCP port ranges that drift on
// each reboot. A port that's free one session can throw EACCES the next
// even though nothing is listening on it. Vite's `strictPort: false`
// only retries on EADDRINUSE, NOT EACCES — so the dev server crashes
// hard instead of incrementing. Pre-probe the port at config-eval time
// (before Vite starts) and walk upward until one binds. The main process
// reads the actual URL from process.env.ELECTRON_RENDERER_URL (set by
// electron-vite once the server is up), so a shifted port stays in sync.
//
// listen() errors (EACCES/EADDRINUSE) are async, so we can't try/catch
// them synchronously. Spawn a one-shot node process that walks the ports
// and prints the first that binds; read the result synchronously.
function pickBindablePort(start: number, host: string, maxTries = 50): number {
  const script =
    `(function(){` +
    `var net=require('net'),h=${JSON.stringify(host)},s=${start},m=${maxTries};` +
    `function w(p){` +
    `if(p>=s+m){console.log(s);process.exit(0)}` +
    `var srv=net.createServer();` +
    `srv.once('error',function(){w(p+1)});` +
    `srv.once('listening',function(){srv.close();console.log(p);process.exit(0)});` +
    `srv.listen(p,h)` +
    `}` +
    `w(s)` +
    `})()`
  try {
    const out = execFileSync('node', ['-e', script], {
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).toString().trim()
    const port = parseInt(out, 10)
    return Number.isFinite(port) && port > 0 ? port : start
  } catch {
    // Spawn failed (node missing?) — fall back to the requested port;
    // Vite's strictPort:false still handles EADDRINUSE at startup.
    return start
  }
}

const rendererDevPort = Number.parseInt(
  process.env['PARNASSUS_RENDERER_PORT'] ?? '6173',
  10,
)

const rendererPort = pickBindablePort(
  Number.isFinite(rendererDevPort) ? rendererDevPort : 6173,
  '127.0.0.1',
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
      port: rendererPort,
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
