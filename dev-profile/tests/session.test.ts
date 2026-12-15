import { afterEach, beforeEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import type { RawAccess } from 'rivetkit/db'
import { randomUUID } from 'node:crypto'
import { apply, migrate, snapshot, claim, placements } from '../shared/store.ts'
import { sessionId, subject, type Mutation, type Placement } from '../shared/model.ts'
import { allowed, ticket } from '../shared/auth.ts'

let db: Database
const sql: Pick<RawAccess, 'execute'> = {
  execute: async <R extends Record<string, unknown>>(q: string, ...params: unknown[]) =>
    db.query(q).all(...(params as (string | number)[])) as R[],
}
const cmd = (
  op: string,
  expected: number,
  args: string[] = [],
  key = 'test',
  other: Partial<Mutation> = {},
): Mutation => ({ op, key, expected, args, request: randomUUID(), ...other })
const run = (...values: Parameters<typeof cmd>) => apply(sql, cmd(...values))
beforeEach(async () => {
  db = new Database(':memory:')
  await migrate(sql)
  await run('start', 0, ['Test'])
})
afterEach(() => db.close())

test('check and reopen stable numbered steps, including across phases and actor wakes', async () => {
  await run('write', 1, [], 'test', {
    source: '# Inspect\n## Phase 1 — First\n- [ ] Read\n## Phase 2 — Last\n- [ ] Proof\n',
  })
  const before = (await snapshot(sql)).plan!
  await run('check', 2, ['01', '02'])
  await migrate(sql)
  const done = await snapshot(sql)
  expect(done.recent[0]).toMatchObject({ checked: 2, total: 2, complete: true, title: 'Inspect' })
  expect(before.phases[1].steps[0].uid).toBeTruthy()
  expect(done.plan!.phases[1].steps[0].uid).toBe(before.phases[1].steps[0].uid)
  await run('uncheck', 3, ['02'])
  expect((await snapshot(sql)).recent[0].complete).toBe(false)
})
test('deduplicates successful operations, rejects stale edits and reused request ids', async () => {
  const change = cmd('check', 1, ['01'])
  const receipt = await apply(sql, change)
  await run('check', 2, ['02'])
  expect(await apply(sql, change)).toEqual(receipt)
  await expect(apply(sql, { ...change, args: ['03'] })).rejects.toThrow('different change')
  await expect(run('check', 2, ['03'])).rejects.toThrow('Plan changed')
  await expect(run('check', 3, ['03', '100'])).rejects.toThrow('No step')
  const actual = await snapshot(sql)
  expect(actual.revision).toBe(3)
  expect(actual.recent[0].checked).toBe(2)
})
test('work on two plans can overlap, view changes stay local, and switching preserves progress', async () => {
  await run('quick', 1, ['Read', 'Check', 'Test'], 'review')
  await run('check', 1, ['01'], 'test')
  await run('check', 1, ['01', '02'], 'review')
  expect((await snapshot(sql, 'test')).plan!.revision).toBe(2)
  expect((await snapshot(sql)).active).toBe('review')
  await run('use', 4, [], 'test')
  expect((await snapshot(sql)).recent.map((s) => s.name)).toEqual(['test', 'review'])
  expect((await snapshot(sql)).plan!.revision).toBe(2)
})
test('end clears temporary work, retains saved and running work, and cannot be undone by replay', async () => {
  await run('quick', 1, ['Forget', 'This step'], 'scratch')
  await run('quick', 2, ['Remote', 'Finish'], 'deep')
  await run('handoff', 1, [], 'deep')
  await run('end', 4)
  const ended = await snapshot(sql)
  expect(ended).toMatchObject({ ended: true, active: '', recent: [], total: 0 })
  expect(ended.plan).toBeUndefined()
  await expect(snapshot(sql, 'scratch')).rejects.toThrow('Unknown plan')
  expect((await snapshot(sql, 'test')).plan!.title).toBe('Test')
  expect((await snapshot(sql, '', 0, true)).recent.map((r) => r.name)).toEqual(['deep', 'test'])
  expect((await snapshot(sql, 'deep')).recent.map((r) => r.name)).toEqual(['deep'])
  await expect(run('start', 0, ['Again'])).rejects.toThrow('ended')
  await expect(run('new', 5, ['Again'], 'again')).rejects.toThrow('ended')
  await run('check', 2, ['01'], 'deep')
  expect(subject((await snapshot(sql, 'deep')).plan!)).toMatchObject({ complete: true, handoff: false })
  await expect(run('undo', 3, ['1'], 'deep')).rejects.toThrow('ended')
})
test('a source reference is read-only and cannot be replaced with a new outline', async () => {
  const md = '## Phase 1 — Search\n- [x] Trace'
  await run('import', 1, ['Linked', 'repo@revision/plan.md'], 'linked', { source: md })
  await expect(run('undo', 1, ['1'], 'linked')).rejects.toThrow('linked')
  await expect(run('write', 1, [], 'linked', { source: md, replace: true })).rejects.toThrow('linked')
  expect((await snapshot(sql)).recent[0].complete).toBe(true)
})
test('a long day is paginated, and discarded scratch text does not remain in receipts', async () => {
  for (let n = 1; n <= 1000; n++) await run('quick', n, ['Review', 'Private text'], 'p-' + n)
  expect((await snapshot(sql)).recent).toHaveLength(20)
  expect((await snapshot(sql, '', 1000)).recent[0].name).toBe('test')
  await run('end', 1001)
  expect(db.query("SELECT COUNT(*) as n FROM receipts WHERE response LIKE '%Private text%'").get()).toEqual({
    n: 0,
  })
  expect(db.query('SELECT COUNT(*) as n FROM plans').get()).toEqual({ n: 1 })
})
test('an agent has one live location per host and a handoff has only one owner across hosts', async () => {
  const entry: Placement = {
    host: 'M5',
    tier: 'F',
    agent: 'codex',
    session: 'session:' + randomUUID(),
    anchor: 'block:' + randomUUID(),
    key: 'test',
    pin: false,
    ready: false,
  }
  await claim(sql, entry, '')
  const second = { ...entry, session: 'session:' + randomUUID(), anchor: 'block:' + randomUUID() }
  await expect(claim(sql, second, '')).rejects.toThrow('already owns')
  await claim(sql, { ...second, host: 'hive' }, '')
  await claim(sql, { ...entry, ready: true }, '')
  expect((await claim(sql, entry, '')).ready).toBe(true)
  await claim(sql, second, entry.session)
  await expect(claim(sql, { ...entry, ready: true }, '')).rejects.toThrow()
  const deep: Placement = { ...entry, tier: 'D', pin: true }
  await claim(sql, deep, '')
  await expect(claim(sql, { ...second, tier: 'D', pin: true, host: 'hive' }, '')).rejects.toThrow()
  expect((await placements(sql)).length).toBe(3)
  await run('end', 1)
  await expect(claim(sql, second, entry.session)).rejects.toThrow('unavailable')
})
test('origin is validated and changes to a nested revision cannot replay a request', async () => {
  const change = cmd('new', 1, ['Sample'], 'sample', {
    origin: { host: 'M5', dirty: true, revision: '1'.repeat(40) },
  })
  await apply(sql, change)
  await expect(apply(sql, { ...change, origin: { ...change.origin!, dirty: false } })).rejects.toThrow(
    'different change',
  )
  await expect(run('new', 2, ['Bad'], 'bad', { project: '..' })).rejects.toThrow()
})
test('a read ticket cannot be promoted, replayed against another session or used after expiry', () => {
  const secret = randomUUID(),
    id = sessionId(),
    signed = ticket(id, 'read', '', secret)
  expect(allowed(signed, id, secret)).toBe(true)
  expect(allowed({ ...signed, role: 'session' }, id, secret)).toBe(false)
  expect(allowed(signed, sessionId(), secret)).toBe(false)
  expect(allowed({ ...signed, expires: '0' }, id, secret)).toBe(false)
  expect(allowed(signed, id, randomUUID())).toBe(false)
  expect(allowed({ ...signed, plan: 'other' }, id, secret)).toBe(false)
})
