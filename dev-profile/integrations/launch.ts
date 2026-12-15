import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { statSync } from 'node:fs'
import { agents, prepare, profile, type Agent, type Tier } from './agents.ts'
import { begin, clean, load, locked, slug } from '../buildplan/plan.ts'
import { exe, openRex, rex } from '../buildplan/rex.ts'

export type Launch = {
  tier: Tier
  agent: Agent
  name: string
  cwd?: string
  plan?: string
  executor: boolean
  background: boolean
  preview: boolean
  client?: string
  task?: string
}

export function parse(args: string[], cwd = process.cwd()): Launch {
  const [letter, ...rest] = args
  const tier = letter?.toUpperCase() as Tier
  if (!['L', 'F', 'D'].includes(tier)) throw Error('Use L, F or D.')
  const option = (flag: string) => {
    const i = rest.indexOf(flag)
    if (i < 0) return
    const value = rest[i + 1]
    if (!value || value.startsWith('--')) throw Error('Missing value for ' + flag)
    rest.splice(i, 2)
    return value
  }
  const takes = (flag: string) => {
    const i = rest.indexOf(flag)
    if (i < 0) return false
    rest.splice(i, 1)
    return true
  }
  const chosen = option('--agent')
  const dir = option('--cwd')
  const client = option('--client')
  const plan = option('--plan')
  const task = option('--task')
  const executor = takes('--executor')
  const background = takes('--background')
  const preview = takes('--dry-run')
  const agent = (chosen ?? (agents.includes(rest[0] as Agent) ? rest.shift() : 'codex')) as Agent
  if (!agents.includes(agent)) throw Error('Choose codex, claude or pi.')
  if (rest.some((s) => s.startsWith('-'))) throw Error('Unknown option. Run ' + tier + ' --help.')
  if (executor && (tier !== 'L' || agent !== 'codex')) throw Error('--executor is for Light Codex.')
  if (plan && tier === 'L') throw Error('Use F for a build plan.')
  if (task && tier !== 'D') throw Error('--task starts an explicit Deep handoff on Hive.')
  if (
    task &&
    (!task.trim() || task.length > 8000 || /^[\s]*[-@]/.test(task) || /[\x00-\x08\x0b-\x1f\x7f]/.test(task))
  )
    throw Error('Use a short, plain-text handoff.')
  if (plan && (!slug(plan) || slug(plan).length > 100)) throw Error('Use a saved plan name.')
  const name = clean(rest.join(' ') || plan || (tier === 'D' ? 'Handoff' : basename(dir || cwd) || agent))
  if (!name || name.length > 90) throw Error('Use a short session title.')
  if (tier === 'D' && dir && !dir.startsWith('/')) throw Error('Use an absolute VPS path with --cwd.')
  const folder = tier === 'D' ? dir : resolve(cwd, dir || '.')
  if (tier !== 'D' && !statSync(folder!).isDirectory()) throw Error('Choose a working directory.')
  return {
    tier,
    agent,
    name,
    cwd: folder,
    plan: plan && slug(plan),
    background,
    preview,
    executor,
    client,
    task,
  }
}

export function route(p: Launch) {
  return {
    host: p.tier === 'D' ? 'hive' : 'M5',
    mode: { L: 'Light', F: 'Focused', D: 'Deep' }[p.tier],
    agent: p.agent,
    directory: p.cwd ?? 'VPS home',
    title: p.name,
    panes: p.tier === 'L' ? ['Agent', 'Shell'] : ['Agent', 'Build plan'],
    ...(p.tier === 'D' ? { handoff: !!p.task } : {}),
    ...(p.tier === 'L'
      ? { approval: p.agent === 'pi' ? 'Pi direct tools' : 'Bypass', executor: p.executor }
      : {}),
  }
}

type Created = { session_id: string; initial_windows: { block_ids: string[] }[] }
export function launch(p: Launch) {
  const result = route(p)
  if (p.preview) return result
  const remote = p.tier === 'D'
  if (!remote && process.platform !== 'darwin') throw Error('Start L and F on the M5.')
  const target = remote ? ['-S', 'hive'] : []
  const short = (slug(p.name) || 'work').slice(0, 48)
  const key = p.plan || short + '-' + randomUUID().slice(0, 8)
  const label = p.tier + ' · ' + p.name
  const runtime = remote ? '/home/jrg/.local/share/dev-profile' : profile
  const bun = remote ? '/home/jrg/.bun/bin/bun' : process.execPath
  const command = [
    bun,
    join(runtime, 'integrations/launch.ts'),
    'pane',
    p.tier,
    p.agent,
    p.tier === 'L' ? '-' : key,
    p.name,
    p.plan ? 'existing' : 'new',
    p.executor ? 'executor' : 'plain',
    ...(p.task ? [p.task] : []),
  ]
  if (p.tier === 'F' && p.plan) load(key)
  const created = rex<Created>(
    ...target,
    'new',
    '--json',
    ...(p.cwd ? ['-c', p.cwd] : []),
    '--window',
    result.mode,
    label,
    '--',
    ...command,
  )
  const anchor = created.initial_windows[0].block_ids[0]
  let selected = false
  if (!p.background) {
    try {
      const { clients } = rex<{
        clients: { client_id: string; info?: { kind: string; platform: string } }[]
      }>(...target, 'client', 'ls', '--json')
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
            created.session_id,
            '-b',
            anchor,
            'session_id=' + created.session_id,
          ],
          { timeout: 10000, stdio: 'pipe' },
        )
        selected = true
      }
    } catch {
      /* The session is already running even if the client left. */
    }
    if (!selected) console.error('Session created. Select ' + label + ' in Rex.')
  }
  return {
    ...result,
    session_id: created.session_id,
    anchor,
    selected,
    ...(p.tier === 'L' ? {} : { plan: key }),
  }
}

export function pane(args: string[]) {
  const [mode, kind, id, title, existing, connector, task] = args
  if (!agents.includes(kind as Agent) || !['L', 'F', 'D'].includes(mode))
    throw Error('Invalid session options.')
  const tier = mode as Tier,
    agent = kind as Agent
  const key = tier === 'L' ? undefined : id
  const anchor = process.env.REX_BLOCK
  if (
    !process.stdin.isTTY ||
    process.env.TERM_PROGRAM !== 'rex' ||
    !anchor ||
    !/^block:[a-f0-9-]{36}$/i.test(anchor)
  )
    throw Error('Open this command in a fresh Rex terminal.')
  const view = rex<{ session_id: string }>('session', 'inspect', anchor, '--json')
  const here = rex<{ foreground?: { pid: number }; child?: { pid: number } }>(
    '-s',
    view.session_id,
    'block',
    'call',
    '-b',
    anchor,
    'process',
  )
  if (here.foreground?.pid !== process.pid && here.child?.pid !== process.pid)
    throw Error('The terminal does not own this launch.')
  const { file, args: flags, env } = prepare(agent, tier, key, connector === 'executor')
  if (key) {
    locked(() => (existing === 'existing' ? load(key) : begin(title, key)))
    openRex(anchor, key)
  } else {
    rex(
      '-s',
      view.session_id,
      'split',
      '-b',
      anchor,
      '--split=below',
      '--ratio',
      '23',
      '--focus=false',
      '--label',
      'Shell',
      '-c',
      process.cwd(),
      '--json',
    )
  }
  env.PATH = [
    join(profile, 'bin'),
    join(homedir(), '.local/bin'),
    join(homedir(), '.bun/bin'),
    '/opt/homebrew/bin',
    process.env.PATH,
  ]
    .filter(Boolean)
    .join(':')
  process.execve!(
    file,
    [file, ...flags, ...(tier === 'D' && task ? [task] : [])],
    env as Record<string, string>,
  )
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2)
    if (args[0] === 'pane') pane(args.slice(1))
    else if (args.includes('--help')) {
      console.log('L  Light     M5  ·  stock CLI and shell, direct execution')
      console.log('F  Focused   M5  ·  agent and live build plan')
      console.log('D  Deep     VPS  ·  persistent Hive session for a handoff')
      console.log('Choose [codex|claude|pi] ["Title"] [--cwd DIR] [--background] [--dry-run]')
      console.log('F and D can reuse --plan KEY. L codex supports --executor.')
      console.log('D --task "Outcome" sends a Deep handoff. A title by itself just labels the session.')
    } else {
      const request = parse(args)
      const result = launch(request)
      if (!process.stdout.isTTY || request.preview) console.log(JSON.stringify(result, null, 2))
      else
        console.log(
          [
            request.tier + ' · ' + result.title,
            result.host,
            result.agent,
            ...('plan' in result && result.plan ? ['plan ' + result.plan] : []),
          ].join('   '),
        )
    }
  } catch (e: any) {
    console.error(
      'Rex launch failed. ' +
        clean(
          String(e.stderr?.toString().trim() || (e.cmd ? 'Check the target host and folder.' : e.message)),
        ),
    )
    if (process.argv[2] === 'pane' && process.stdin.isTTY) {
      console.error('Press Enter to close.')
      process.stdin.once('data', () => process.exit(1)).resume()
    }
    process.exitCode = 1
  }
}
