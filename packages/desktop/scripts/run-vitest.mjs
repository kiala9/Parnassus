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
register(new URL('./vitest-esbuild-loader.mjs', import.meta.url))

const forwardedArgs = process.argv.slice(2)
process.argv = [
  process.argv[0],
  'vitest',
  'run',
  '--pool=threads',
  ...forwardedArgs,
]

await import('vitest/vitest.mjs')
