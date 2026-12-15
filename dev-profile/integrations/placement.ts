import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { profile } from './agents.ts'
import { exe, rex } from '../buildplan/rex.ts'
import { currentHost, homeOf, targetOf, type Launch } from './routing.ts'
import type { Placement } from '../shared/model.ts'

export type Start = Launch & { key: string; pin: boolean; previous: string; label: string }
export type Window = { session_id: string; anchor: string }
type Created = { session_id: string; initial_windows: { block_ids: string[] }[] }
export function command(p: Start) {
  const { task, ...metadata } = p
  const home = homeOf(p.host)
  const runtime =
    p.host === currentHost
      ? profile
      : p.host === 'M5'
        ? join(home, 'dotfiles/dev-profile')
        : join(
            home,
            '.local/share',
            process.env.DEV_PROFILE_HIVE_RUNTIME === 'pilot' ? 'dev-profile-pilot' : 'dev-profile',
          )
  return [
    ...targetOf(p.host),
    'new',
    '--json',
    '--shell=none',
    '-c',
    p.cwd || home,
    '--window',
    p.role ? 'Coordination' : { L: 'Light', F: 'Focused', D: 'Deep' }[p.tier],
    p.label,
    '--',
    join(home, '.bun/bin/bun'),
    join(runtime, 'integrations/launch.ts'),
    'pane',
    JSON.stringify(metadata),
    ...(task ? [task] : []),
  ]
}
export function create(p: Start): Window {
  const made = rex<Created>(...command(p))
  return { session_id: made.session_id, anchor: made.initial_windows[0].block_ids[0] }
}
export function active(entry: Placement) {
  const target = targetOf(entry.host)
  const all = rex<{ sessions: { session_id: string }[] }>(...target, 'ls', '--json')
  if (!all.sessions.some((s) => s.session_id === entry.session)) return false
  const list = rex<{ blocks: { block_id: string }[] }>(
    ...target,
    '-s',
    entry.session,
    'block',
    'ls',
    '--json',
  )
  return list.blocks.some((b) => b.block_id === entry.anchor)
}
export function select(p: Launch, w: Window, label: string) {
  if (p.background) return false
  const target = targetOf(p.host)
  try {
    const { clients } = rex<{ clients: { client_id: string; info?: { kind: string; platform: string } }[] }>(
      ...target,
      'client',
      'ls',
      '--json',
    )
    const apps = clients.filter((c) => c.info?.kind === 'app' && c.info.platform === 'macos')
    const app = apps.find((c) => c.client_id === p.client) || (apps.length === 1 ? apps[0] : undefined)
    if (app) {
      execFileSync(
        exe,
        [
          '--autostart=false',
          ...target,
          '-C',
          app.client_id,
          'do',
          'session.select',
          '-s',
          w.session_id,
          '-b',
          w.anchor,
          'session_id=' + w.session_id,
        ],
        { timeout: 10000, stdio: 'pipe' },
      )
      return true
    }
  } catch {
    /* The client may have disconnected during the launch. */
  }
  console.error('Open ' + label + ' on ' + p.host + ' in Rex.')
  return false
}
export function ownTerminal() {
  const anchor = process.env.REX_BLOCK
  if (
    !process.stdin.isTTY ||
    process.env.TERM_PROGRAM !== 'rex' ||
    !anchor ||
    !/^block:[a-f0-9-]{36}$/i.test(anchor)
  )
    throw Error('Open this command in a fresh Rex terminal.')
  const { session_id } = rex<{ session_id: string }>('session', 'inspect', anchor, '--json')
  const here = rex<{ foreground?: { pid: number }; child?: { pid: number } }>(
    '-s',
    session_id,
    'block',
    'call',
    '-b',
    anchor,
    'process',
  )
  if (here.foreground?.pid !== process.pid && here.child?.pid !== process.pid)
    throw Error('The terminal does not own this launch.')
  return { session_id, anchor }
}
export function matches(r: Placement, p: Start) {
  if (p.role) return r.role === p.role
  if (r.role || r.tier !== p.tier) return false
  if (p.tier === 'D') return r.key === p.key
  return r.host === p.host && r.pin === p.pin && (!p.pin || r.key === p.key)
}
