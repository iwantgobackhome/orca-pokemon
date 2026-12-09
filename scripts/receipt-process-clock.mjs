import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// Linux exposes a nanosecond-resolution CPU clock for an entire process,
// including its threads. Read only the workerd descendant of this Miniflare.
// The reader is outside the Worker and never consumes its CPU allowance.
export async function workerdClock() {
  const children = (await readFile('/proc/' + process.pid + '/task/' + process.pid + '/children', 'utf8'))
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const matches = []
  for (const pid of children) {
    if ((await readFile('/proc/' + pid + '/comm', 'utf8')).trim() === 'workerd') matches.push(pid)
  }
  if (matches.length !== 1) throw Error('Expected one workerd child, found ' + matches.length)
  const reader = spawn(
    'python3',
    [
      '-u',
      '-c',
      [
        'import ctypes, sys, time',
        'clock = ctypes.c_int()',
        'error = ctypes.CDLL(None).clock_getcpuclockid(int(sys.argv[1]), ctypes.byref(clock))',
        'if error: raise OSError(error, "workerd process CPU clock")',
        'for line in sys.stdin: print(time.clock_gettime_ns(clock.value))'
      ].join('\n'),
      matches[0]
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] }
  )
  const lines = createInterface({ input: reader.stdout })[Symbol.asyncIterator]()
  return {
    async now() {
      reader.stdin.write('\n')
      const { value, done } = await lines.next()
      if (done) throw Error('workerd CPU clock unavailable')
      return Number(value) / 1e6
    },
    close() {
      reader.stdin.end()
    }
  }
}
