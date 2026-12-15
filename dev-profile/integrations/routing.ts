import { existsSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { clean, slug } from '../buildplan/plan.ts'
import { attached } from '../shared/context.ts'
import { validId } from '../shared/model.ts'
import { agents, type Agent, type Tier } from './agents.ts'

export type Host = 'M5' | 'hive'
export const currentHost: Host = process.platform === 'darwin' ? 'M5' : 'hive'
export const homeOf = (host: Host) => (host === 'hive' ? '/home/jrg' : '/Users/jrg')
export const targetOf = (host: Host) =>
  host === currentHost ? [] : ['-S', host === 'hive' ? 'hive' : 'ssh://m5']
export type Launch = {
  tier: Tier
  agent: Agent
  host: Host
  name: string
  cwd?: string
  session?: string
  plan?: string
  task?: string
  executor: boolean
  background: boolean
  preview: boolean
  client?: string
  offline: boolean
  role?: string
  project?: string
  revision?: string
  sourceDirty?: boolean
  explicitDir?: boolean
  model?: string
  sourceHost?: Host
  named?: boolean
}
export function projectPath(project: string, host: Host) {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(project)) throw Error('Choose a project directory.')
  return join(homeOf(host), host === 'M5' && project === 'arc' ? 'infinity' : '', project)
}
export function mapPath(value: string, host: Host) {
  const path = resolve(value)
  const home = homeOf(host)
  if (path === home || path.startsWith(home + '/')) return path
  const other = homeOf(host === 'M5' ? 'hive' : 'M5')
  if (path === other) return home
  if (path.startsWith(other + '/')) {
    const suffix = path.slice(other.length + 1)
    if (host === 'M5' && /^arc(\/|$)/.test(suffix)) return join(home, 'infinity', suffix)
    if (host === 'hive' && /^infinity\/arc(\/|$)/.test(suffix))
      return join(home, suffix.slice('infinity/'.length))
    return join(home, suffix)
  }
  return path
}
export function repository(dir: string) {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  try {
    const root = git('rev-parse', '--show-toplevel')
    const project = basename(root)
    if (!/^[a-zA-Z0-9][\w.-]{0,95}$/.test(project)) return {}
    return {
      project,
      revision: git('rev-parse', 'HEAD'),
      sourceDirty: !!git('status', '--porcelain', '--untracked-files=normal'),
    }
  } catch {
    return {}
  }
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
  const chosen = option('--agent'),
    dir = option('--cwd'),
    client = option('--client'),
    plan = option('--plan'),
    task = option('--task')
  const source = option('--from'),
    explicit = option('--session'),
    role = option('--role'),
    model = option('--model')
  const local = takes('--local') || takes('--m5'),
    vps = takes('--vps'),
    offline = takes('--offline'),
    fresh = takes('--fresh')
  const executor = takes('--executor'),
    background = takes('--background'),
    preview = takes('--dry-run')
  const agent = (chosen ?? (agents.includes(rest[0] as Agent) ? rest.shift() : 'codex')) as Agent
  if (!agents.includes(agent)) throw Error('Choose codex, claude or pi.')
  if (rest.some((t) => t.startsWith('-'))) throw Error('Unknown option. Run ' + tier + ' --help.')
  if (executor && (tier !== 'L' || agent !== 'codex')) throw Error('--executor is for Light Codex.')
  if ((plan || explicit || role || offline || vps) && tier === 'L')
    throw Error('Light runs on M5 without a plan.')
  if ((local && vps) || (offline && (vps || explicit || tier !== 'F')) || (fresh && explicit))
    throw Error('Conflicting launch options.')
  if (source && !/^block:[a-f0-9-]{36}$/i.test(source)) throw Error('Use an exact Rex block ID.')
  if (model && (!role || !/[a-z0-9]/i.test(model) || !/^\w[\w./:-]{0,149}$/.test(model) || agent === 'codex'))
    throw Error('Use a valid coordinator model.')
  if (role && (offline || explicit || plan || tier !== 'F'))
    throw Error('Launch a coordinator with F and its project. Use --local for M5.')
  if (role && !/^(orch|cord-[a-z0-9_-]{1,70})$/.test(role)) throw Error('Unknown coordination role.')
  if (task && tier !== 'D') throw Error('--task starts an explicit Deep handoff.')
  if (
    task &&
    (!task.trim() || task.length > 8000 || /^\s*[-@]/.test(task) || /[\x00-\x08\x0b-\x1f\x7f]/.test(task))
  )
    throw Error('Use a short, plain-text handoff.')
  if (plan && (!slug(plan) || slug(plan).length > 100)) throw Error('Use a saved plan name.')
  const inherited = (source ? attached('rex-' + source) : process.env.BUILDPLAN_SESSION) || undefined
  const session =
    explicit ||
    (!fresh && !offline && tier !== 'L' && !role && (tier === 'D' || local || vps) ? inherited : undefined)
  if (session && !validId(session)) throw Error('Use the full working session ID from buildplan sessions.')
  const host: Host = tier === 'L' || local || offline ? 'M5' : 'hive'
  const name = clean(
    rest.join(' ') ||
      plan ||
      (role?.startsWith('cord-') ? role.slice(5) : tier === 'D' ? 'Handoff' : basename(dir || cwd) || agent),
  )
  if (!name || name.length > 90) throw Error('Use a short session title.')
  if (host !== currentHost && dir && !dir.startsWith('/'))
    throw Error('Use an absolute path for another host.')
  const path =
    dir && !(session && source && !explicit && (local || vps))
      ? resolve(cwd, dir)
      : !session && (tier !== 'D' || !!role || !!repository(cwd).project)
        ? cwd
        : undefined
  const folder = path ? mapPath(path, host) : undefined
  if (host === currentHost && folder && (!existsSync(folder) || !statSync(folder).isDirectory()))
    throw Error('Choose a working directory on ' + host + '.')
  const sourceRepo = path && tier !== 'L' && existsSync(path) ? repository(path) : {}
  if (role && !sourceRepo.project) throw Error('Choose a Git project for coordination.')
  return {
    tier,
    agent,
    host,
    offline,
    name,
    model,
    named: !!rest.length,
    sourceHost: currentHost,
    cwd: folder,
    session,
    plan: plan && slug(plan),
    task,
    executor,
    background,
    preview,
    client,
    role,
    explicitDir: !!dir,
    ...sourceRepo,
  }
}
export function route(p: Launch) {
  return {
    host: p.host,
    mode: { L: 'Light', F: 'Focused', D: 'Deep' }[p.tier],
    agent: p.agent,
    directory: p.cwd ?? (p.session ? 'Session project' : homeOf(p.host)),
    title: p.name,
    panes: p.tier === 'L' ? ['Agent', 'Shell'] : ['Agent', 'Build plan'],
    ...(p.tier === 'L'
      ? { approval: p.agent === 'pi' ? 'Pi direct tools' : 'Bypass', executor: p.executor }
      : { storage: p.offline ? 'M5' : 'Hive', session: p.session, role: p.role }),
    ...(p.tier === 'D' ? { handoff: !!p.task } : {}),
    ...(p.sourceDirty && p.host !== currentHost ? { unpublishedFiles: 'Remain on the source computer' } : {}),
  }
}
export function projectAtTarget(project: string, host: Host) {
  const defaultPath = projectPath(project, host)
  if (host === currentHost)
    for (const base of ['', 'infinity', 'source', 'work']) {
      const dir = join(homeOf(host), base, project)
      if (existsSync(join(dir, '.git'))) return dir
    }
  return defaultPath
}
