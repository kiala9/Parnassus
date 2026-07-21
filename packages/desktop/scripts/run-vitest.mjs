import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { register, syncBuiltinESMExports } from 'node:module'

const originalExec = childProcess.exec

childProcess.exec = function patchedExec(command, options, callback) {
  if (typeof command === 'string' && command.trim().toLowerCase() === 'net use') {
    const cb = typeof options === 'function' ? options : callback
    if (cb) process.nextTick(() => cb(null, '', ''))
    const child = new EventEmitter()
    child.kill = () => false
    child.stdin = null
    child.stdout = null
    child.stderr = null
    return child
  }

  return originalExec(command, options, callback)
}

syncBuiltinESMExports()
// Native esbuild works under Linux/WSL/CI-Linux and is ~20-50x faster on
// transform/collect than the TypeScript-transpiler fallback. The fake was a
// Windows-native-Node-era workaround (added in the P1 foundation commit); only
// register it on win32. Override with MUSES_FAKE_ESBUILD=1 (force on) / =0
// (force off) if a host needs the other behavior.
const forceFake = process.env.MUSES_FAKE_ESBUILD
const useFakeEsbuild =
  forceFake === '1' || (forceFake !== '0' && process.platform === 'win32')
if (useFakeEsbuild) {
  register(new URL('./vitest-esbuild-loader.mjs', import.meta.url))
}

/**
 * Drop any caller `--pool` / `--pool=…` so the runner injects exactly one.
 * Supports both `--pool=forks` and `--pool forks`.
 */
function stripPoolArgs(args) {
  const out = []
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--pool') {
      i += 1
      continue
    }
    if (typeof arg === 'string' && arg.startsWith('--pool=')) {
      continue
    }
    out.push(arg)
  }
  return out
}

// Default stays threads (fast path). Forks required for process.chdir tests —
// override with MUSES_VITEST_POOL=forks (or vmThreads) without editing the script.
const pool = (process.env.MUSES_VITEST_POOL ?? 'threads').trim() || 'threads'
const forwardedArgs = stripPoolArgs(process.argv.slice(2))
process.argv = [
  process.argv[0],
  'vitest',
  'run',
  `--pool=${pool}`,
  ...forwardedArgs,
]

await import('vitest/vitest.mjs')
