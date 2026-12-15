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

export function prepare(agent: Agent, tier: Tier, key?: string, executor = false) {
  const isLight = tier === 'L'
  const env = { ...process.env }
  const file = binary(agent, isLight)
  for (const name of [
    'BUILDPLAN_NAME',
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
  env.BUILDPLAN_NAME = key
  env.DEV_PROFILE_MODE = tier === 'F' ? 'Focused' : 'Deep'
  const context = readFileSync(join(profile, 'HERE.md'), 'utf8')
    .trim()
    .replaceAll('{{plan}}', key)
    .replaceAll('{{mode}}', tier === 'F' ? 'Focused on M5' : 'Deep on the Hive VPS')
  const detail =
    tier === 'D'
      ? '\nAfter Josh gives you the outcome, own it through verification and authorized delivery on the VPS. Reuse an existing work unit or handoff where applicable. Do not duplicate a running assignment.'
      : ''
  const args =
    agent === 'codex'
      ? [
          '-c',
          'developer_instructions=' + JSON.stringify(context + detail),
          '-c',
          'shell_environment_policy.set.BUILDPLAN_NAME=' + JSON.stringify(key),
          '-c',
          'shell_environment_policy.set.DEV_PROFILE_MODE=' + JSON.stringify(env.DEV_PROFILE_MODE),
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
          context + detail,
        ]
  return { file, env, args }
}
