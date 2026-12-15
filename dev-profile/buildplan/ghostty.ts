import { execFileSync } from 'node:child_process'
import { basename, join } from 'node:path'
import { begin, bind, boundPlan, load, locked, previousView, setView, slug } from './plan.ts'

function script(code: string, ...args: string[]) {
  return execFileSync('/usr/bin/osascript', ['-', ...args], {
    input: 'on run argv\ntell application "Ghostty"\n' + code + '\nend tell\nend run',
    encoding: 'utf8',
    timeout: 7000,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim()
}

export function terminalId() {
  const tty = execFileSync('/usr/bin/tty', [], {
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'ignore'],
  }).trim()
  return script('return id of first terminal whose tty is (item 1 of argv)', tty)
}

function columns(tty: string) {
  if (!/^\/dev\/ttys[0-9]+$/.test(tty)) return 0
  return Number(execFileSync('/bin/stty', ['-f', tty, 'size'], { encoding: 'utf8' }).trim().split(/\s+/)[1])
}

export function openGhostty(target?: string, name?: string, shared?: string) {
  if (process.platform !== 'darwin') throw Error('Ghostty split is available on the Mac.')
  const anchor = target || terminalId()
  if (!/^[a-f0-9-]{36}$/i.test(anchor)) throw Error('Pass a Ghostty terminal ID.')
  const key = 'ghostty-' + anchor.toLowerCase()
  const viewKey = shared ? key + '-' + shared : key
  return locked(() => {
    const tab = script(
      `
      set targetId to item 1 of argv
      repeat with w in windows
        repeat with t in tabs of w
          if targetId is in (id of every terminal of t) then return id of every terminal of t
        end repeat
      end repeat
      error "Ghostty terminal not found"
    `,
      anchor,
    ).split(', ')
    const current = boundPlan(key)
    const plan = shared
      ? { name: shared }
      : locked(() => {
          if (!name && current) return load(current)
          const title = name || basename(process.cwd()) || 'Work'
          return begin(title, name ? slug(title) : slug(title + '-' + anchor.slice(-8)))
        })
    const old = previousView(viewKey)
    if (!shared) bind(key, plan.name)
    if (old && tab.includes(old)) return { name: plan.name, terminal: old, reused: true }
    const [id, tty, parent] = script(
      `
      set originId to item 1 of argv
      set originTerm to first terminal whose id is originId
      set conf to new surface configuration
      set command of conf to (quoted form of (item 2 of argv)) & " " & (quoted form of (item 3 of argv)) & " --session " & (quoted form of (item 4 of argv)) & " sidecar --follow"
      set wait after command of conf to false
      set panel to split originTerm direction right with configuration conf
      set name override of panel to "Build plan"
      perform action "goto_split:left" on panel
      delay 0.18
      return {id of panel, tty of panel, tty of originTerm}
    `,
      anchor,
      process.execPath,
      join(import.meta.dir, 'buildplan.ts'),
      shared || key,
    ).split(', ')
    setView(viewKey, id)
    const width = columns(tty)
    const targetCols = Math.max(14, Math.round((width + columns(parent)) * 0.2))
    for (let i = 0; i < 6; i++) {
      const delta = columns(tty) - targetCols
      if (Math.abs(delta) <= 2) break
      const distance = Math.max(2, Math.round(Math.abs(delta) * 6))
      script(
        'set originId to item 1 of argv\nperform action (item 2 of argv) on (first terminal whose id is originId)\ndelay 0.06',
        anchor,
        'resize_split:' + (delta > 0 ? 'right' : 'left') + ',' + distance,
      )
    }
    return { name: plan.name, terminal: id, reused: false }
  }, 'views')
}
