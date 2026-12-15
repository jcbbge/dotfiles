import { test, expect, beforeEach, afterEach } from 'bun:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'

const source = join(import.meta.dir, '..')
let home: string
const at = (name: string) => join(home, name)
function file(name: string, contents: string) {
  const dest = at(name)
  mkdirSync(join(dest, '..'), { recursive: true })
  writeFileSync(dest, contents, { mode: 0o700 })
}

function install(args: string[] = [], fail = false) {
  const result = Bun.spawnSync([join(source, 'install'), ...args], {
    env: { HOME: home, PATH: at('fake') + ':/usr/bin:/bin', FAIL_LIVE: fail ? '1' : '0' },
  })
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'profile-install-'))
  file('.bun/bin/bun', 'test')
  file(
    'fake/rex',
    `#!/bin/sh
if test "$FAIL_LIVE" = 1 && test "$#" = 4; then exit 1;fi
printf '%s\\n' '{"diagnostics":[],"actions":[{"name":"l"},{"name":"f"},{"name":"d"},{"name":"buildplan"},{"name":"work_resume"},{"name":"d_local"},{"name":"f_local"}]}'
`,
  )
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

test('installation in an empty home is previewable and repeatable', () => {
  const preview = install(['--preview'])
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('/bin/L')
  expect(existsSync(at('bin/L'))).toBe(false)
  expect(install().code).toBe(0)
  expect(realpathSync(at('.local/bin/orch'))).toBe(realpathSync(join(source, 'bin/orch')))
  for (const key of ['L', 'F', 'D'])
    expect(realpathSync(at('bin/' + key))).toBe(realpathSync(join(source, 'bin/session')))
  expect(install().stdout).toContain('Already installed')
  expect(readFileSync(at('.config/rex/init.lua'), 'utf8').split('buildplan.lua')).toHaveLength(2)
  expect(existsSync(at('.local/share/buildplan/plans'))).toBe(true)
  expect(existsSync(at('.claude'))).toBe(false)
})

test('upgrade preserves the old data and saves recoverable backups', () => {
  file('.claude/buildplan/plans/old.json', 'unchanged')
  file('.claude/buildplan/sessions/one', 'old')
  file('.claude/buildplan/plan.ts', 'prior')
  file('bin/buildplan', 'old-cli')
  file('.config/rex/init.lua', '-- user settings\n')
  expect(install().code).toBe(0)
  expect(readFileSync(at('.local/share/buildplan/plans/old.json'), 'utf8')).toBe('unchanged')
  expect(readFileSync(at('.local/share/buildplan/sessions/one'), 'utf8')).toBe('old')
  expect(readFileSync(at('.config/rex/init.lua'), 'utf8')).toContain('-- user settings')
  const backups = at('.local/state/dev-profile/backups')
  const backup = join(backups, readdirSync(backups)[0])
  expect(readFileSync(join(backup, 'bin/buildplan'), 'utf8')).toBe('old-cli')
  expect(readFileSync(join(backup, '.claude/buildplan/plan.ts'), 'utf8')).toBe('prior')
  expect(install().code).toBe(0)
  expect(readdirSync(backups)).toHaveLength(1)
})

test('the installer preserves custom orchestrators', () => {
  file('.config/orch/orch', 'custom')
  mkdirSync(at('.local/bin'), { recursive: true })
  symlinkSync(at('.config/orch/orch'), at('.local/bin/orch'))
  expect(install().code).toBe(1)
  expect(readFileSync(at('.config/orch/orch'), 'utf8')).toBe('custom')
  expect(existsSync(at('bin/F'))).toBe(false)
})
test('a preexisting shortcut stops installation before any file is replaced', () => {
  file('bin/F', 'existing tool')
  expect(install().code).toBe(1)
  expect(readFileSync(at('bin/F'), 'utf8')).toBe('existing tool')
  expect(existsSync(at('bin/L'))).toBe(false)
  expect(existsSync(at('dev-profile'))).toBe(false)
})

test('a failed post-install Rex check rolls back the changed files', () => {
  file('bin/buildplan', 'old-cli')
  expect(install([], true).code).toBe(1)
  expect(readFileSync(at('bin/buildplan'), 'utf8')).toBe('old-cli')
  expect(existsSync(at('bin/D'))).toBe(false)
  expect(existsSync(at('.config/rex/init.lua'))).toBe(false)
  expect(existsSync(at('dev-profile'))).toBe(false)
})
