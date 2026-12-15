import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { begin, bind, boundPlan, clean, load, locked, previousView, recordId, setView, slug } from './plan.ts'

type Block = { block_id: string; window_id: string; flavor: string }
type Status = { records?: { id: string }[] }
type View = { session_id: string; label: string; windows: { window_id: string; focused_block_id: string }[] }

export function rexPath(platform: NodeJS.Platform, home: string, installed: string | null) {
  if (installed) return installed
  if (platform === 'linux') return join(home, '.local/bin/rex')
  return join(
    home,
    'Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex',
  )
}
export const exe = rexPath(process.platform, homedir(), Bun.which('rex'))
const cli = join(import.meta.dir, 'buildplan.ts')
export function rex<T>(...args: string[]): T {
  const result = execFileSync(exe, ['--autostart=false', ...args], {
    encoding: 'utf8',
    timeout: 12000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return JSON.parse(result || '{}')
}
export function openRex(anchor: string, name?: string, freshShell = false) {
  if (!/^block:[a-f0-9-]{36}$/i.test(anchor)) throw Error('Use a full Rex block ID.')
  const key = 'rex-' + anchor
  return locked(() => {
    const view = rex<View>('session', 'inspect', anchor, '--json')
    const call = <T>(...args: string[]) => rex<T>('-s', view.session_id, ...args)
    const { blocks } = call<{ blocks: Block[] }>('block', 'ls', '--json')
    const terminal = 'com.superlogical.terminal.shell'
    const parent = blocks.find((b) => b.block_id === anchor && b.flavor === terminal)
    if (!parent) throw Error('Select a shell in a Rex tab.')
    const inTab = blocks.filter((b) => b.window_id === parent.window_id && b.flavor === terminal)
    if (
      freshShell &&
      (view.windows.length !== 1 || blocks.length !== 1 || view.windows[0].focused_block_id !== anchor)
    )
      return
    const before = boundPlan(key)
    const beforeId = previousView(key)
    const plan = locked(() => {
      if (!name && before) return load(before)
      const title = clean(name || view.label || 'Work')
      return begin(title, name ? slug(title) : (slug(title) || 'work').slice(0, 60) + '-' + anchor.slice(-10))
    })
    const record = recordId(plan.name)
    const matches = (id: string, wanted: string) => {
      const status = call<Status>('block', 'call', '-b', id, 'program_status')
      return status.records?.some((r) => r.id === wanted)
    }
    const same = inTab.find((b) => b.block_id !== anchor && matches(b.block_id, record))
    const owner =
      before &&
      beforeId &&
      inTab.some((b) => b.block_id === beforeId && b.block_id !== anchor) &&
      matches(beforeId, recordId(before))
        ? beforeId
        : undefined
    let id = same?.block_id || owner
    bind(key, plan.name)
    if (!id) {
      const created = call<{ block_ids: string[] }>(
        'split',
        '-b',
        anchor,
        '--split=right',
        '--ratio',
        '20',
        '--focus=false',
        '--label',
        'Build plan',
        '--shell=none',
        '--json',
        '--',
        process.execPath,
        cli,
        '--session',
        key,
        'sidecar',
        '--follow',
      )
      id = created.block_ids[0]
    }
    if (!same || id === beforeId) setView(key, id)
    const until = Date.now() + 3000
    while (!matches(id, record)) {
      if (Date.now() >= until) throw Error('Plan pane has not reported ready in ' + id)
      Bun.sleepSync(40)
    }
    return { name: plan.name, session_id: view.session_id, block_id: id, reused: !!(same || owner) }
  }, 'views')
}
