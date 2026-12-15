import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rexPath } from '../buildplan/rex.ts'
import { launch, parse, route, reason } from '../integrations/launch.ts'
import { roleId, revisionHint } from '../integrations/handoff.ts'
import { command, matches, type Start } from '../integrations/placement.ts'
import { mapPath } from '../integrations/routing.ts'
import { sessionId, type Placement } from '../shared/model.ts'
import { lightCodex, orientation, profile } from '../integrations/agents.ts'

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'profile-check-'))
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

test('Rex server actions find the launcher without shell startup files on either machine', () => {
  expect(rexPath('linux', '/home/jrg', null)).toBe('/home/jrg/.local/bin/rex')
  expect(rexPath('darwin', '/Users/jrg', null)).toContain('/Users/jrg/Library/Application Support/')
  expect(rexPath('linux', '/home/jrg', '/tmp/test-rex')).toBe('/tmp/test-rex')
})
test('one letter routes to the intended computer and layout without submitting a prompt', async () => {
  for (const [letter, host, panes] of [
    ['L', 'M5', ['Agent', 'Shell']],
    ['F', 'hive', ['Agent', 'Build plan']],
    ['D', 'hive', ['Agent', 'Build plan']],
  ] as const) {
    const request = parse([letter, '--dry-run'], folder)
    const result = await launch(request)
    expect(result.host).toBe(host)
    expect(result.agent).toBe('codex')
    expect(result.panes).toEqual([...panes])
    expect(result.directory).toBe(letter === 'D' ? '/home/jrg' : folder)
    expect(request.task).toBeUndefined()
    expect('session_id' in result).toBe(false)
  }
})

test('agent, folder, reuse, and handoff options are explicit', () => {
  expect(parse(['f', '--background', 'pi', 'Work', '--plan', 'A project'], folder)).toMatchObject({
    agent: 'pi',
    tier: 'F',
    cwd: folder,
    background: true,
    plan: 'a-project',
    name: 'Work',
  })
  expect(
    route(parse(['D', '--agent', 'claude', '--cwd', '/home/user/project', '--task', 'Review it'])),
  ).toMatchObject({
    host: 'hive',
    directory: '/home/user/project',
    agent: 'claude',
    handoff: true,
  })
  expect(parse(['L', 'codex', '--executor']).executor).toBe(true)
  for (const args of [
    ['D', '--cwd', 'relative'],
    ['F', '--task', 'run'],
    ['L', '--plan', 'draft'],
    ['F', '--executor'],
    ['L', 'pi', '--executor'],
    ['L', '--agent', 'foo'],
    ['D', '--task', '--help'],
    ['D', '--task', '@secret'],
    ['G'],
    ['F', '--wrong'],
    ['L', '--cwd'],
    ['D', '--plan', '...'],
  ]) {
    expect(() => parse(args, folder)).toThrow()
  }
})

test('a Deep handoff is one argument to Hive and never included in the returned metadata', () => {
  const task = 'Inspect this "example" & report $(anything)'
  const launch = parse(['D', '--background', '--task', task, 'Review'], folder)
  const p: Start = {
    ...launch,
    session: sessionId(),
    label: 'Review',
    key: 'review',
    pin: true,
    previous: '',
  }
  const args = command(p)
  expect(args.slice(0, 3)).toEqual(['-S', 'hive', 'new'])
  expect(args).toContain('--shell=none')
  expect(args).not.toContain(folder)
  expect(args.at(-1)).toBe(task)
  expect(args.filter((a) => a === task)).toHaveLength(1)
  expect(args.slice(0, -1).join(' ')).not.toContain('anything')
  expect(JSON.stringify(route(p))).not.toContain('anything')
  expect(route(p)).toMatchObject({ host: 'hive', handoff: true })
})

test('mapping works in both directions and M5 can work with and without Hive', () => {
  expect(mapPath('/Users/jrg/infinity/arc/apps/api', 'hive')).toBe('/home/jrg/arc/apps/api')
  expect(mapPath('/home/jrg/arc/apps/api', 'M5')).toBe('/Users/jrg/infinity/arc/apps/api')
  expect(mapPath('/Users/jrg-other/arc', 'hive')).toBe('/Users/jrg-other/arc')
  expect(mapPath('/home/jrg/archive', 'M5')).toBe('/Users/jrg/archive')
  expect(route(parse(['F', '--local'], folder))).toMatchObject({ host: 'M5', storage: 'Hive' })
  expect(route(parse(['F', '--offline'], folder))).toMatchObject({ host: 'M5', storage: 'M5' })
  expect(route(parse(['D', '--local'], folder))).toMatchObject({ host: 'M5', storage: 'Hive' })
  expect(() => parse(['D', '--offline'], folder)).toThrow()
  expect(() => parse(['F', '--offline', '--session', sessionId()], folder)).toThrow()
  expect(() => parse(['F', '--local', '--vps'], folder)).toThrow()
  expect(() => parse(['F', '--session', 'bad'], folder)).toThrow()
  expect(() => parse(['F', '--role', 'bad;cmd'], folder)).toThrow()
})

test('deep follows a specific plan even across machines and focused views are independent', () => {
  const request = parse(['D', '--session', sessionId()], folder)
  const p: Start = { ...request, label: 'Review', key: 'review', pin: true, previous: '' }
  const r: Placement = {
    tier: 'D',
    host: 'M5',
    key: 'review',
    session: 's',
    anchor: 'b',
    pin: true,
    agent: 'pi',
    ready: true,
  }
  expect(matches(r, p)).toBe(true)
  expect(matches({ ...r, key: 'other' }, p)).toBe(false)
  expect(matches({ ...r, tier: 'F' }, { ...p, tier: 'F' })).toBe(false)
  expect(
    matches({ ...r, tier: 'F', host: 'hive', pin: false }, { ...p, tier: 'F', pin: false, key: 'another' }),
  ).toBe(true)
  expect(matches({ ...r, tier: 'F', host: 'hive' }, { ...p, tier: 'F', pin: false })).toBe(false)
})

test('orientation is usable as a snippet without revealing the wrong plan or a template', () => {
  const id = sessionId()
  const focused = orientation('Focused', 'draft', { session: id })
  const deep = orientation('Deep', 'draft', { session: id, pin: true })
  const offline = orientation('Focused', 'draft')
  expect(focused).toContain('buildplan --session ' + id + ' here')
  expect(focused).not.toContain(' -p draft')
  expect(deep).toContain('buildplan --session ' + id + ' -p draft handoff')
  expect(deep).not.toContain(' new "Title"')
  expect(offline).toContain('buildplan --local -p draft here')
  expect(offline).not.toContain('Hive by default')
  expect([focused, deep, offline, orientation('a terminal')].join('')).not.toContain('{{')
  expect(() => orientation('Deep', 'do;this', { session: id, pin: true })).toThrow()
})
test('launcher errors leave private request text out of diagnostics', () => {
  expect(reason(new Error('Command failed: rex new --task Private request'))).not.toContain('Private')
  expect(reason({ status: 1, message: 'Failed private request', stderr: 'Private' })).toContain(
    'Check the target',
  )
  expect(reason(new Error('Choose a pending plan.'))).toBe('Choose a pending plan.')
})
test('the same project and role share an actor until the session is ended', () => {
  const id = roleId('arc', 'orch')
  expect(roleId('arc', 'orch')).toBe(id)
  expect(roleId('arc', 'cord-a')).not.toBe(id)
  expect(roleId('arc', 'orch', id)).not.toBe(id)
  expect(roleId('other', 'orch')).not.toBe(id)
  expect(() => revisionHint({ ...parse(['F'], folder), project: 'arc' }, folder)).toThrow('mismatch')
})
test('Light suppresses nested skills and both MCP transports even before a folder is trusted', () => {
  const project = join(folder, 'work')
  mkdirSync(join(project, '.git'), { recursive: true })
  mkdirSync(join(project, '.codex'))
  const skills = join(project, '.agents/skills')
  for (const name of ['one', 'extra/two']) {
    mkdirSync(join(skills, name), { recursive: true })
    writeFileSync(join(skills, name, 'SKILL.md'), 'example')
  }
  symlinkSync(skills, join(skills, 'cycle'))
  const config = join(project, '.codex/config.toml')
  writeFileSync(
    config,
    '[mcp_servers.web]\nurl="https://sample.invalid"\n[mcp_servers.local]\ncommand="fake"\n',
  )
  const flags = lightCodex(project, folder)
  expect(flags).toContain('project_doc_max_bytes=0')
  expect(flags).toContain('skills.bundled.enabled=false')
  expect(flags).toContain('hooks')
  expect(flags.find((x) => x.startsWith('skills.config='))?.match(/enabled=false/g)).toHaveLength(2)
  expect(flags.join(' ')).not.toContain('sample.invalid')
  const servers = flags.filter((x) => x.startsWith('mcp_servers.'))
  expect(servers).toHaveLength(2)
  expect(servers.every((f) => f.includes('enabled=false'))).toBe(true)
  writeFileSync(config, 'developer_instructions="local"')
  expect(() => lightCodex(project, folder)).toThrow('clean folder')
})

test('Executor is opt-in and keeps its tool restrictions', () => {
  mkdirSync(join(folder, '.codex'))
  writeFileSync(
    join(folder, '.codex/config.toml'),
    '[mcp_servers.executor]\nurl="https://example.invalid"\nhttp_headers_helper=["helper"]\n' +
      '[mcp_servers.executor.tools.run]\napproval_mode="prompt"\n[mcp_servers.other]\ncommand="other"',
  )
  expect(lightCodex(folder, folder).join(' ')).not.toContain('mcp_servers.')
  const flags = lightCodex(folder, folder, true)
  expect(flags).toContain('mcp_servers.executor.tools.run.approval_mode="prompt"')
  expect(flags.join(' ')).not.toContain('mcp_servers.other')
})

test('only Light bypasses approvals, only Focused and Deep agents get an orientation', () => {
  const stock = join(folder, '.local/share/stock-agent-cli/node_modules/.bin')
  mkdirSync(stock, { recursive: true })
  for (const a of ['codex', 'pi', 'claude']) symlinkSync('/usr/bin/true', join(stock, a))
  const script =
    'import {prepare} from ' +
    JSON.stringify(join(profile, 'integrations/agents.ts')) +
    ';' +
    'const out=[];for(const a of ["codex","claude","pi"])for(const t of ["L","F","D"]){' +
    'const cfg=prepare(a,t,t==="L"?undefined:"the-plan");' +
    'out.push({a,t,args:cfg.args,key:cfg.env.BUILDPLAN_NAME,mode:cfg.env.DEV_PROFILE_MODE,session:cfg.env.BUILDPLAN_SESSION,pin:cfg.env.BUILDPLAN_PIN})}console.log(JSON.stringify(out))'
  const child = Bun.spawnSync([process.execPath, '-e', script], {
    cwd: folder,
    env: {
      HOME: folder,
      PATH: stock,
      BUILDPLAN_NAME: 'wrong',
      BUILDPLAN_SESSION: 'bad',
      BUILDPLAN_PIN: 'bad',
      DEV_PROFILE_MODE: 'wrong',
    },
  })
  expect(child.exitCode).toBe(0)
  for (const { a, t, args, key, mode, session, pin } of JSON.parse(child.stdout.toString())) {
    expect(session).toBeUndefined()
    expect(pin).toBeUndefined()
    const flags = args.join(' ')
    expect(flags.includes('--dangerously-')).toBe(t === 'L' && a !== 'pi')
    expect(flags.includes('the-plan')).toBe(t !== 'L')
    expect(flags).not.toContain('{{')
    expect(key).toBe(t === 'L' ? undefined : 'the-plan')
    expect(mode).toBe(t === 'L' ? undefined : t === 'F' ? 'Focused' : 'Deep')
    if (t === 'L' && a === 'pi') expect(args).toContain('--no-mcp')
    if (t === 'L' && a === 'claude') expect(args).toContain('--safe-mode')
    if (t === 'D') expect(flags).toContain('authorized delivery')
  }
})
