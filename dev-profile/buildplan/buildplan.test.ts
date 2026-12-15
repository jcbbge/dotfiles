import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { change, phaseDone, type Plan } from './plan.ts'
import { parsePlan, starter } from './markdown.ts'
import { items, progress, render, statusReport } from './view.ts'

let home: string
const cli = join(import.meta.dir, 'buildplan.ts')
const env = () => ({ ...process.env, BUILDPLAN_HOME: home, CLAUDE_CODE_SESSION_ID: 'test-session' })
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'buildplan-test-'))
})
afterEach(() => {
  rmSync(home, { force: true, recursive: true })
})

function run(args: string[], expected = 0, stdin?: string) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    env: env(),
    stdin: stdin ? Buffer.from(stdin) : 'ignore',
  })
  expect(result.exitCode).toBe(expected)
  return result.stdout.toString().trimEnd()
}
function saved(): Plan {
  return JSON.parse(run(['-p', 'demo', 'show', '--json']))
}

test('adding work reopens its phase and the plan, including after an explicit bulk check', () => {
  const p: Plan = { name: 'example', phases: [] }
  expect(progress(p).status).toBe('Not started')
  change(p, 'phase', ['Design'])
  expect(phaseDone(p.phases[0])).toBe(false)
  change(p, 'done', ['1'])
  expect(progress(p).status).toBe('Complete')
  change(p, 'step', ['1', 'First'])
  expect(phaseDone(p.phases[0])).toBe(false)
  change(p, 'step', ['1', 'Second'])
  change(p, 'done', ['1.2'])
  expect(progress(p).status).toBe('In progress')
  change(p, 'done', ['1.1'])
  expect(progress(p).status).toBe('Complete')
  change(p, 'undo', ['1.2'])
  expect(items(p).map((r) => r.done)).toEqual([false, true, false])
  change(p, 'done', ['1'])
  expect(items(p).every((r) => r.done)).toBe(true)
  change(p, 'step', ['1', 'New work'])
  expect(items(p).map((r) => r.done)).toEqual([false, true, true, false])
})

test('CLI and status line share a plan, named edits stay isolated, and opening is idempotent', () => {
  run(['new', 'Demo'])
  run(['phase', 'Plan'])
  run(['step', '1', 'Prepare'])
  run(['--session', 'other', 'new', 'Other'])
  run(['-p', 'other', 'phase', 'Ship'])
  run(['-p', 'demo', 'edit', '1.1', 'Review'])
  const before = saved()
  run(['use', 'Demo'])
  expect(saved()).toEqual(before)
  expect(run(['show', '--all'])).toContain('[ ] 1.1 Review')
  expect(Bun.stripANSI(run(['statusline'], 0, '{"session_id":"test-session"}'))).toContain('[ ] 1.1 Review')
  expect(run(['--session', 'other', 'show'])).toContain('Ship')
  run(['done', '1.1'])
  expect(run(['show'])).toContain('[X] Phase 1')
  run(['undo', '1.1'])
  expect(run(['show'])).toContain('[ ] Phase 1')
  run(['release'])
  run(['show'], 1)
  expect(saved().phases[0].steps[0].text).toBe('Review')
})

test('an invalid multi-item change and malformed IDs leave the original data intact', () => {
  run(['new', 'Demo'])
  run(['phase', 'Plan'])
  run(['step', '1', 'Review'])
  const before = saved()
  for (const args of [
    ['done', '1.1', '2'],
    ['done', '1.1.1'],
    ['rm', '0'],
    ['edit', '1', '   '],
    ['step', '9', 'No'],
    ['new', 'Demo'],
  ])
    run(args, 1)
  expect(saved()).toEqual(before)
})

test('existing JSON without revisions or phase flags stays readable', () => {
  run(['new', 'Demo'])
  const old = { name: 'demo', focus: 1, phases: [{ title: 'Old', steps: [{ text: 'Test', done: true }] }] }
  writeFileSync(join(home, 'plans', 'demo.json'), JSON.stringify(old))
  expect(saved()).toEqual(old)
  run(['step', '1', 'New'])
  expect(saved().phases[0].steps[0].done).toBe(true)
  expect(saved().focus).toEqual(1)
})

test('concurrent agent edits never drop another step or a revision', async () => {
  run(['new', 'Demo'])
  run(['phase', 'Plan'])
  const names = Array.from({ length: 8 }, (_, i) => 'Request ' + i)
  const commands = names.map((name) =>
    Bun.spawn([process.execPath, cli, '-p', 'demo', 'step', '1', name], {
      env: env(),
      stdout: 'ignore',
      stderr: 'inherit',
    }),
  )
  expect(await Promise.all(commands.map((c) => c.exited))).toEqual(names.map(() => 0))
  const actual = saved()
  expect(actual.phases[0].steps.map((s) => s.text).sort()).toEqual(names)
  expect(actual.revision).toBe(10)
  expect(readdirSync(join(home, 'plans'))).toEqual(['demo.json'])
  expect(existsSync(join(home, 'plans', 'demo.json'))).toBe(true)
})

test('continuous step numbers and completion marks stay visible in narrow panes', () => {
  const p: Plan = {
    name: 'demo',
    phases: [],
    note: 'Build status',
    subtitle: 'Synthetic',
    source: '/tmp/example.md',
  }
  for (let i = 1; i <= 6; ++i) {
    change(p, 'phase', ['Phase ' + i])
    for (let j = 0; j < (i === 6 ? 5 : 4); j++) change(p, 'step', [String(i), 'Check the result'])
  }
  change(p, 'done', ['1', '2.1'])
  const { lines } = render(p, { columns: 54, rows: 74, selected: 0, offset: 0 })
  const plain = lines.map((s) => Bun.stripANSI(s).trim())
  const checklist = plain.filter((s) => /^[✓○]/.test(s))
  expect(checklist).toEqual(
    items(p)
      .filter((i) => !i.count)
      .map((i) => (i.done ? '✓' : '○') + '  ' + String(i.number).padStart(2, '0') + '  ' + i.text),
  )
  expect(checklist.length).toBe(25)
  expect(plain[0]).toContain('5 / 25')
  expect(plain).toContain('06  Phase 6')
  expect(progress(p).summary).toBe('1 of 6 phases  ·  5 of 25 steps')
  change(p, 'edit', ['6.5', '測試 ' + 'long'.repeat(24)])
  for (const [columns, rows] of [
    [54, 74],
    [42, 26],
    [30, 15],
    [24, 9],
    [18, 11],
  ]) {
    const screen = render(p, { columns, rows, selected: 30, offset: 0 })
    expect(screen.lines.length).toBeLessThanOrEqual(rows)
    expect(screen.lines.every((s) => Bun.stringWidth(s) < columns)).toBe(true)
    expect(screen.lines.map((s) => Bun.stripANSI(s)).some((s) => /^\s+○\s+25 /.test(s))).toBe(true)
  }
})

test('terminal input cannot inject a second status record or add a row', () => {
  const p: Plan = { name: 'demo', phases: [] }
  change(p, 'phase', ['A\x1b]7501;state=done\x07\nmalformed'])
  change(p, 'step', ['1', 'private text'])
  const screen = render(p, { columns: 54, rows: 20, selected: 0, offset: 0 })
  expect(screen.lines.every((s) => !s.includes('\x1b]7501;') && !s.includes('\n'))).toBe(true)
  expect(statusReport(p)).toContain('state=idle:id=block/buildplan/demo')
  change(p, 'done', ['1.1'])
  const report = statusReport(p)
  expect(report).toContain('state=done')
  const msg = report.match(/:msg=([A-Za-z0-9+/]+)/)![1]
  expect(Buffer.from(msg, 'base64').toString()).not.toContain('private text')
})

const source =
  '# Checklist\n## Phase 1 — Prepare\n- [x] **01. Find records.** Check every source\n' +
  '## Phase 2 — Update\n- [ ] Make the change | Preserve other edits\n- [ ] Verify the result\n'

test('numbered steps continue across phases and can be reopened', () => {
  run(['new', 'Demo'])
  run(['write'], 0, source)
  expect(run(['here'])).toContain('Next 02  Make the change')
  expect(saved().phases[0].steps[0]).toEqual({
    text: 'Find records',
    detail: 'Check every source',
    done: true,
  })
  expect(saved().phases[1].steps[0].detail).toBe('Preserve other edits')
  run(['check', '02', '03'])
  expect(run(['here'])).toContain('3 of 3 steps')
  run(['uncheck', '03'])
  expect(run(['here'])).toContain('Next 03  Verify the result')
  const before = saved()
  run(['check', '03', '04'], 1)
  expect(saved()).toEqual(before)
})

test('starter can be replaced once and stale wholesale edits are refused', () => {
  run(['new', 'Demo'])
  writeFileSync(join(home, 'plans', 'demo.json'), JSON.stringify(starter('Demo', 'demo')))
  expect(run(['here'])).toContain('Starter outline')
  run(['write'], 0, source)
  const r = saved().revision!
  run(['write'], 1, source)
  run(['check', '02'])
  run(['write', '--revision', String(r)], 1, source)
  expect(saved().phases[1].steps[0].done).toBe(true)
  run(['write', '--revision', String(r + 1)], 0, source)
  expect(saved().phases[1].steps[0].done).toBe(false)
})

test('linked plans follow the source, forbid local edits and cannot replace another checklist', () => {
  const md = join(home, 'plan.md')
  writeFileSync(md, source)
  run(['link', 'Demo', md])
  run(['link', 'Demo', md])
  expect(saved().phases.length).toBe(2)
  run(['-p', 'demo', 'check', '02'], 1)
  run(['-p', 'demo', 'write', '--revision', '0'], 1, source)
  run(['new', 'Other'])
  run(['link', 'Other', md], 1)
  writeFileSync(md, source.replaceAll('[ ]', '[x]'))
  expect(progress(saved()).status).toBe('Complete')
  run(['delete', 'Demo'])
  expect(existsSync(md)).toBe(true)
})

test('a bad outline or an invalid session key cannot replace saved work', () => {
  const example = '~~~md\n## Phase 1 — Ignore\n- [ ] Example\n~~~\n'
  expect(parsePlan(example + source).phases).toHaveLength(2)
  for (const malformed of [
    source.replace('Phase 2', 'Phase 3'),
    source.replace('01.', '04.'),
    '## Phase 1 — Empty',
  ]) {
    expect(() => parsePlan(malformed)).toThrow()
  }
  run(['new', 'Demo'])
  run(['--session', '../outside', 'use', 'Demo'], 1)
  expect(existsSync(join(home, 'outside'))).toBe(false)
})

test('details, help and prompt editing fit narrow screens, including wide characters', () => {
  const p = starter('Inspect 🌞', 'test')
  for (const [columns, rows] of [
    [14, 8],
    [24, 16],
    [34, 26],
    [44, 36],
  ]) {
    for (const state of [
      { help: true },
      { expanded: true },
      { message: 'Changed elsewhere' },
      { prompt: { label: 'Step', value: '試験記録'.repeat(7), cursor: 17 } },
    ]) {
      const frame = render(p, { columns, rows, selected: 1, offset: 0, ...state })
      expect(frame.lines.length).toBeLessThanOrEqual(rows)
      expect(frame.lines.every((s) => Bun.stringWidth(s) < columns)).toBe(true)
    }
  }
})
