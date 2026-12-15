import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export type Tier = 'L' | 'F' | 'D'
export type Agent = 'codex' | 'claude' | 'pi'
const home = homedir()
const state = join(home, '.local', 'state', 'dev-profile', 'light')
export const profile = resolve(import.meta.dir, '..')
export const agents: Agent[] = ['codex', 'claude', 'pi']

export function binary(agent: Agent, light: boolean) {
  const stock = join(home, '.local/share/stock-agent-cli/node_modules/.bin', agent)
  // The ordinary Pi launcher intentionally drops system prompts. Only these
  // explicit shortcuts use the same installation's upstream CLI directly.
  const pi = Bun.which('pi') ?? join(home, '.local/bin/pi')
  const installed = existsSync(pi) ? realpathSync(pi) : pi
  const upstream = installed.includes('/pi-isolated/') ? join(dirname(installed), 'upstream') : pi
  const choices =
    agent === 'pi'
      ? [stock, upstream, '/opt/homebrew/bin/pi', '/usr/local/bin/pi']
      : light
        ? ['/opt/homebrew/bin/' + agent, '/usr/local/bin/' + agent, stock]
        : [Bun.which(agent), '/opt/homebrew/bin/' + agent, join(home, '.local/bin', agent), stock]
  const path = choices.find((p) => p && existsSync(p))
  if (!path) throw Error('No installed ' + agent + ' CLI found.')
  return path
}

function authLink(folder: string, file: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const dest = join(folder, 'auth.json')
  if (!existsSync(file)) return
  try {
    symlinkSync(file, dest)
  } catch (e: any) {
    if (e.code !== 'EEXIST') throw e
    if (lstatSync(dest).isSymbolicLink() && realpathSync(dest) !== realpathSync(file))
      throw Error('Unexpected sign-in link in ' + folder)
  }
}

function projectFiles(cwd: string, homeDir: string) {
  const files = new Set<string>()
  const seen = new Set<string>()
  function collect(path: string) {
    const dir = realpathSync(path)
    if (seen.has(dir)) return
    seen.add(dir)
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const file = join(dir, entry.name)
      if (entry.name === 'SKILL.md') files.add(realpathSync(file))
      else if (
        entry.isDirectory() ||
        (entry.isSymbolicLink() && existsSync(file) && lstatSync(realpathSync(file)).isDirectory())
      )
        collect(file)
    }
  }
  const dirs = new Set([homeDir])
  let dir = resolve(cwd)
  while (dir !== dirname(dir)) {
    dirs.add(dir)
    if (existsSync(join(dir, '.git'))) break
    dir = dirname(dir)
  }
  for (const base of dirs) {
    const skills = join(base, '.agents', 'skills')
    if (!existsSync(skills)) continue
    collect(skills)
  }
  return { files: [...files], dirs }
}

export function lightCodex(cwd: string, homeDir: string = home, executor = false) {
  const { files, dirs } = projectFiles(cwd, homeDir)
  const args = [
    '--no-daemon',
    '--dangerously-bypass-approvals-and-sandbox',
    '--disable',
    'hooks',
    '--disable',
    'apps',
    '--disable',
    'plugins',
    '--disable',
    'memories',
    '-c',
    'project_doc_max_bytes=0',
    '-c',
    'skills.bundled.enabled=false',
    '-c',
    'skills.include_instructions=false',
  ]
  if (files.length)
    args.push(
      '-c',
      'skills.config=[' +
        files.map((path) => '{path=' + JSON.stringify(path) + ',enabled=false}').join(',') +
        ']',
    )
  for (const base of dirs) {
    if (base === homeDir) continue
    const local = join(base, '.codex/config.toml')
    if (!existsSync(local)) continue
    const data = Bun.TOML.parse(readFileSync(local, 'utf8')) as Record<string, unknown>
    for (const [name, server] of Object.entries(data.mcp_servers ?? {})) {
      if (!/^[\w-]+$/.test(name)) throw Error('Unknown local connector name. Use a clean working folder.')
      if (executor && name === 'executor') throw Error('Use a folder without a project Executor override.')
      // The bootstrap parser needs a valid transport even before it loads a trusted project.
      const transport = server?.url ? 'url="https://disabled.invalid"' : 'command="/usr/bin/false"'
      args.push('-c', 'mcp_servers.' + name + '={enabled=false,required=false,' + transport + '}')
    }
    if (data.developer_instructions || data.model_instructions_file || data.notify)
      throw Error('This directory adds agent instructions. Start Light in a clean folder.')
  }
  if (executor) {
    const config = Bun.TOML.parse(readFileSync(join(homeDir, '.codex/config.toml'), 'utf8')) as any
    const target = config.mcp_servers?.executor
    if (!target?.url || !target?.http_headers_helper) throw Error('Executor is not configured here.')
    // Keep the existing tool policies and helper. Never read the helper’s credential.
    for (const [name, value] of Object.entries(target)) {
      if (
        ![
          'url',
          'http_headers_helper',
          'tools',
          'enabled',
          'startup_timeout_sec',
          'tool_timeout_sec',
        ].includes(name)
      )
        throw Error('Review the new Executor setting before using Light with it.')
      if (name === 'tools') {
        for (const [tool, data] of Object.entries(value as Record<string, object>)) {
          if (!/^[a-zA-Z0-9_-]+$/.test(tool)) throw Error('Unexpected tool name.')
          for (const [key, item] of Object.entries(data))
            args.push('-c', 'mcp_servers.executor.tools.' + tool + '.' + key + '=' + JSON.stringify(item))
        }
      } else args.push('-c', 'mcp_servers.executor.' + name + '=' + JSON.stringify(value))
    }
  }
  return args
}

export type Orientation = { session?: string; pin?: boolean; origin?: string; role?: string; model?: string }
export function orientation(mode: string, key?: string, options: Orientation = {}) {
  const host = process.platform === 'darwin' ? 'M5' : 'the Hive VPS'
  if (options.session && !/^s-[0-9a-f]{32}$/.test(options.session)) throw Error('Use a working session ID.')
  if ((key || options.pin) && (!key || !/^[a-z0-9-]+$/.test(key))) throw Error('Use a plan key.')
  const local = !options.session && !!key
  const command = options.session
    ? 'buildplan --session ' + options.session + (options.pin ? ' -p ' + key : '')
    : local
      ? 'buildplan --local -p ' + key
      : 'buildplan'
  const location = options.session
    ? 'The shared working session is ' +
      options.session +
      '. ' +
      (options.pin ? 'Stay on plan ' + key + '.' : 'The pane follows the active plan.')
    : local
      ? 'This is a local file plan on M5. Keep it offline.'
      : 'Use the assigned session. If none is attached, find the intended one with buildplan sessions and pass --session ID explicitly.'
  const next = options.pin
    ? 'Work only on the assigned plan.'
    : local
      ? 'Use only this file plan.'
      : 'For a new request use ' +
        command +
        ' quick "Title" "First step" "Final check" or ' +
        command +
        ' new "Title" for a saved plan.'
  const context = readFileSync(join(profile, 'HERE.md'), 'utf8')
    .trim()
    .replaceAll('{{command}}', command)
    .replaceAll('{{location}}', location)
    .replaceAll('{{mode}}', mode + ' on ' + host)
    .replaceAll('{{next}}', next)
    .replaceAll(
      '{{routing}}',
      local
        ? 'Keep this offline session local.'
        : 'Keep coordination and delegated work on Hive by default. Keep the M5 available for local models. Use the M5 when explicitly selected and avoid local fan-out.',
    )
  const detail = [
    mode === 'Deep'
      ? 'After Josh supplies an outcome, use ' +
        command +
        ' handoff on a pending plan and own it through verification and authorized delivery. If ownership ends before completion, record why and use ' +
        command +
        ' return.'
      : '',
    options.origin,
    options.role,
  ]
  return [context, ...detail].filter(Boolean).join('\n')
}
if (import.meta.main) {
  const {
    DEV_PROFILE_MODE: mode,
    BUILDPLAN_SESSION: session,
    BUILDPLAN_PIN: pin,
    BUILDPLAN_NAME: key,
  } = process.env
  console.log(
    orientation(mode === 'Deep' || mode === 'Focused' ? mode : 'a terminal', pin || key, {
      session,
      pin: !!pin,
    }),
  )
}
export function prepare(agent: Agent, tier: Tier, key?: string, executor = false, options: Orientation = {}) {
  const isLight = tier === 'L'
  const env = { ...process.env }
  const file = binary(agent, isLight)
  for (const name of [
    'BUILDPLAN_NAME',
    'BUILDPLAN_SESSION',
    'BUILDPLAN_PIN',
    'DEV_PROFILE_HIVE_RUNTIME',
    'BUILDPLAN_HOME',
    'CODEX_SESSION_ID',
    'CODEX_THREAD_ID',
    'CODEX_TOOL_CALL_ID',
    'DEV_PROFILE_MODE',
    'CLAUDE_CODE_SESSION_ID',
    'CLAUDECODE',
    'PI_CODING_AGENT_DIR',
    'CLAUDE_CODE_SIMPLE',
  ])
    delete env[name]
  if (isLight) {
    if (executor && agent !== 'codex') throw Error('Executor in Light is available with Codex.')
    if (agent === 'claude')
      return {
        file,
        env,
        args: [
          '--safe-mode',
          '--dangerously-skip-permissions',
          '--strict-mcp-config',
          '--disable-slash-commands',
        ],
      }
    const folder = join(state, agent)
    authLink(folder, join(home, agent === 'pi' ? '.pi/agent/auth.json' : '.codex/auth.json'))
    if (agent === 'pi')
      return {
        file,
        env,
        args: [
          '--agent-dir',
          folder,
          '--no-extensions',
          '--no-skills',
          '--no-prompt-templates',
          '--no-context-files',
          '--no-themes',
          '--no-approve',
          '--no-mcp',
        ],
      }
    env.CODEX_HOME = folder
    return { file, env, args: lightCodex(process.cwd(), home, executor) }
  }
  if (!key || !/^[a-z0-9-]+$/.test(key)) throw Error('A plan key is required.')
  const settings: Record<string, string> = { DEV_PROFILE_MODE: tier === 'F' ? 'Focused' : 'Deep' }
  if (options.session) {
    settings.BUILDPLAN_SESSION = options.session
    if (options.pin) settings.BUILDPLAN_PIN = key
  } else settings.BUILDPLAN_NAME = key
  Object.assign(env, settings)
  const context = orientation(settings.DEV_PROFILE_MODE, key, options)
  const args =
    agent === 'codex'
      ? [
          '--no-daemon',
          '-c',
          'developer_instructions=' + JSON.stringify(context),
          '-c',
          'shell_environment_policy.set.DEV_PROFILE_MODE=' + JSON.stringify(settings.DEV_PROFILE_MODE),
          ...Object.entries(settings)
            .filter(([name]) => name !== 'DEV_PROFILE_MODE')
            .flatMap(([name, value]) => [
              '-c',
              'shell_environment_policy.set.' + name + '=' + JSON.stringify(value),
            ]),
        ]
      : [
          ...(agent === 'pi'
            ? [
                '--no-extensions',
                '--no-skills',
                '--no-prompt-templates',
                '--no-context-files',
                '-e',
                'builtin:llama.cpp',
                '-e',
                'builtin:codemode',
                '-e',
                'builtin:tool-search',
                '-e',
                'builtin:mcp',
              ]
            : []),
          '--append-system-prompt',
          context,
        ]
  if (options.model && agent !== 'codex') args.push('--model', options.model)
  return { file, env, args }
}
