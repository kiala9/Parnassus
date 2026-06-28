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

const forwardedArgs = process.argv.slice(2)
process.argv = [
  process.argv[0],
  'vitest',
  'run',
  '--pool=threads',
  ...forwardedArgs,
]

await import('vitest/vitest.mjs')
