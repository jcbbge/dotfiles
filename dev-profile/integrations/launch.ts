import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { realpathSync } from 'node:fs'
import { agents, prepare, profile } from './agents.ts'
import { begin, clean, load, locked, slug } from '../buildplan/plan.ts'
import { openRex, rex } from '../buildplan/rex.ts'
import {
  currentHost,
  homeOf,
  mapPath,
  parse,
  projectAtTarget,
  route,
  targetOf,
  type Launch,
} from './routing.ts'
import { active, create, matches, ownTerminal, select, type Window, type Start } from './placement.ts'
import { capacity, originOf, revisionHint, roleHint, roleSession } from './handoff.ts'
import { checkName, subject, validId, type Placement } from '../shared/model.ts'
import { withSession } from '../shared/client.ts'
import { createSession } from '../shared/commands.ts'
import { openSessionPane } from '../shared/rex.ts'

export { parse, route, type Launch } from './routing.ts'
function describe(p: Start, window: Window, reused: boolean) {
  const selected = select(p, window, p.label)
  return { ...route(p), ...window, selected, reused, ...(p.tier === 'L' ? {} : { plan: p.key }) }
}
function useExisting(p: Start, entry: Placement) {
  if (p.task)
    throw Error(
      'That handoff already has a terminal. No request was sent. Resume ' +
        entry.session +
        ' on ' +
        entry.host +
        '.',
    )
  if (!entry.ready)
    throw Error('This launch is still starting. Check ' + entry.session + ' on ' + entry.host + '.')
  const window = { session_id: entry.session, anchor: entry.anchor }
  return describe(
    {
      ...p,
      host: entry.host,
      agent: entry.agent,
      cwd: entry.folder || mapPath(p.cwd ?? homeOf(entry.host), entry.host),
    },
    window,
    true,
  )
}
export async function launch(request: Launch) {
  if (request.preview) return route(request)
  const short = (slug(request.name) || 'work').slice(0, 48)
  const key = request.plan || short + '-' + randomUUID().slice(0, 8)
  const p: Start = {
    ...request,
    key,
    pin: request.tier === 'D' || !!(request.plan && request.session),
    previous: '',
    label: request.tier + ' · ' + request.name,
  }
  if (p.tier === 'L' || p.offline) {
    if (p.plan) load(p.key)
    return describe(p, create(p), false)
  }
  if (!p.session) {
    rex(...targetOf(p.host), 'ls', '--json')
    p.session = p.role
      ? await roleSession(p)
      : await createSession(p.name, p.key, p.project, p.plan, originOf(p))
  }
  const id = p.session
  return withSession(id, async (c) => {
    const [s, locations] = await Promise.all([c.read(p.plan), c.locations()])
    if (!s.plan || (s.ended && !s.plan.handoff))
      throw Error('Session ended. Use --fresh or read a saved plan by key.')
    if (s.ended && p.tier !== 'D')
      throw Error('Only an active Deep handoff can continue in an ended session.')
    p.key = s.plan.name
    if (!p.named) p.name = s.plan.title || s.title || p.key
    if (!p.cwd) {
      const source =
        locations.find((b) => b.ready && b.host === p.host && b.folder) ||
        locations.find((b) => b.ready && b.folder)
      if (source?.folder) p.cwd = mapPath(source.folder, p.host)
      else if (s.project) p.cwd = projectAtTarget(s.project, p.host)
      p.project = s.project
    } else if (s.project && !p.project) p.project = s.project
    if (!p.revision && s.origin && p.project === s.project) {
      p.sourceHost = s.origin.host
      p.revision = s.origin.revision
      p.sourceDirty = s.origin.dirty
    }
    p.cwd ??= homeOf(p.host)
    p.label =
      (p.role === 'orch' ? 'ORCH' : p.role ? 'CORD' : p.tier) +
      ' · ' +
      p.name.slice(0, 70) +
      ' [' +
      id.slice(-8) +
      ']'
    const prior =
      locations.find((r) => matches(r, p)) ??
      (p.tier === 'F' && !p.role ? locations.find((r) => r.role) : undefined)
    if (prior && active(prior)) return useExisting(p, prior)
    if (p.task && (s.plan.handoff || subject(s.plan).complete || s.plan.linked))
      throw Error('Choose a pending, unassigned plan for this handoff. No request was sent.')
    p.previous = prior?.session || ''
    const window = create(p)
    const until = Date.now() + 14000
    for (let delay = 80; Date.now() < until; delay = Math.min(delay * 1.4, 650)) {
      await Bun.sleep(delay)
      const owned = (await c.locations()).find((r) => matches(r, p))
      if (!owned?.ready || owned.session === p.previous) continue
      if (owned.session !== window.session_id) return useExisting(p, owned)
      return describe(p, window, false)
    }
    throw Error(
      'Could not confirm launch. Check ' +
        window.session_id +
        ' on ' +
        p.host +
        ' before retrying session ' +
        id +
        '.',
    )
  })
}

async function pane(p: Start) {
  if (
    !agents.includes(p.agent) ||
    !['L', 'F', 'D'].includes(p.tier) ||
    currentHost !== p.host ||
    (p.tier === 'L' && p.host !== 'M5') ||
    (p.task && p.tier !== 'D')
  )
    throw Error('Invalid session options.')
  const { session_id, anchor } = ownTerminal()
  if (p.cwd && realpathSync(p.cwd) !== realpathSync(process.cwd()))
    throw Error('The destination folder is unavailable. Use --cwd with the correct project.')
  const key = p.tier === 'L' ? undefined : checkName(p.key)
  const origin = revisionHint(p)
  const role = roleHint(p)
  const {
    file,
    args: flags,
    env,
  } = prepare(p.agent, p.tier, key, p.executor, {
    session: p.session,
    pin: p.pin,
    origin,
    role,
    model: p.model,
  })
  await capacity(p)
  if (p.tier === 'L') {
    rex(
      '-s',
      session_id,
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
  } else if (p.offline) {
    locked(() => (p.plan ? load(p.key) : begin(p.name, p.key)))
    openRex(anchor, p.key)
  } else {
    const id = p.session
    if (!id || !validId(id)) throw Error('Choose a working session.')
    const where: Placement = {
      host: p.host,
      tier: p.tier,
      agent: p.agent,
      session: session_id,
      anchor,
      key: p.key,
      pin: p.pin,
      role: p.role,
      folder: process.cwd(),
      ready: false,
    }
    await withSession(id, async (c) => {
      try {
        await c.locate(where, p.previous)
      } catch (e) {
        if ((e as Error).message.includes('already owns')) process.exit(0)
        throw e
      }
      openSessionPane(anchor, id, p.pin ? p.key : '')
      if (p.task) {
        const s = await c.read(p.key)
        if (!s.plan || s.plan.handoff || subject(s.plan).complete || s.plan.linked)
          throw Error('The assignment changed before launch. No request was sent.')
        await c.change({ op: 'handoff', expected: s.plan.revision!, key: p.key, args: [] })
      }
      await c.locate({ ...where, ready: true }, session_id)
    })
  }
  env.PATH = [
    join(profile, 'bin'),
    join(homedir(), 'bin'),
    join(homedir(), '.local/bin'),
    join(homedir(), '.bun/bin'),
    '/opt/homebrew/bin',
    process.env.PATH,
  ]
    .filter(Boolean)
    .join(':')
  const task =
    p.task ??
    (p.role?.startsWith('cord-')
      ? 'Resume the selected workload within the existing authorization. Check the current owner before doing any work.'
      : undefined)
  process.execve!(file, [file, ...flags, ...(task ? [task] : [])], env as Record<string, string>)
}

export function reason(error: unknown) {
  const e = error as { message?: string; cmd?: string; stderr?: unknown; status?: number }
  if (
    e?.cmd ||
    e?.stderr !== undefined ||
    e?.status !== undefined ||
    /^Command failed/i.test(e?.message ?? '')
  )
    return 'Check the target host and folder. Use F --offline for local work.'
  return clean(e?.message || 'Check the host connection.')
}
if (import.meta.main) {
  try {
    const args = process.argv.slice(2)
    if (args[0] === 'pane') await pane({ ...JSON.parse(args[1]), task: args[2] })
    else if (args.includes('--help') || args.includes('-h')) {
      console.log('L  Light     M5   ·  stock CLI and shell, direct execution')
      console.log('F  Focused   Hive ·  agent and live session plan')
      console.log('D  Deep      Hive ·  persistent handoff, pinned to one plan')
      console.log('Choose [codex|claude|pi] ["Title"] [--cwd DIR] [--background] [--dry-run]')
      console.log('F and D support --local for M5, --session ID, --plan KEY and --fresh.')
      console.log('F --offline uses local files on M5. L codex supports --executor.')
      console.log('D --task "Outcome" submits the handoff. A title alone labels the session.')
    } else {
      const request = parse(args)
      const result = await launch(request)
      if (!process.stdout.isTTY || request.preview) console.log(JSON.stringify(result, null, 2))
      else
        console.log(
          [
            request.tier + ' · ' + result.title,
            result.host,
            result.agent,
            'session' in result ? result.session : '',
            'reused' in result && result.reused ? 'Reopened' : '',
          ]
            .filter(Boolean)
            .join('   '),
        )
    }
  } catch (e: any) {
    console.error('Rex launch failed. ' + reason(e))
    if (process.argv[2] === 'pane' && process.stdin.isTTY) {
      console.error('Press Enter to close.')
      process.stdin.once('data', () => process.exit(1)).resume()
    }
    process.exitCode = 1
  }
}
