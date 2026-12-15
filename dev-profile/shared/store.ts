import { createHash } from 'node:crypto'
import type { RawAccess } from 'rivetkit/db'
import type { Plan } from '../buildplan/plan.ts'
import {
  checkName,
  empty,
  subject,
  transition,
  validate,
  slot,
  type Placement,
  type Meta,
  type Mutation,
  type Receipt,
  type Snapshot,
  type Summary,
} from './model.ts'

type Db = Pick<RawAccess, 'execute'>
export async function migrate(db: Db) {
  await db.execute(
    'CREATE TABLE IF NOT EXISTS session_state (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)',
  )
  await db.execute(
    'CREATE TABLE IF NOT EXISTS plans (key TEXT PRIMARY KEY, touched INTEGER NOT NULL, summary TEXT NOT NULL, payload TEXT NOT NULL, temporary INTEGER NOT NULL, handed INTEGER NOT NULL)',
  )
  await db.execute('CREATE INDEX IF NOT EXISTS recent_plans ON plans(touched DESC)')
  await db.execute(
    'CREATE TABLE IF NOT EXISTS receipts (request TEXT PRIMARY KEY, digest TEXT NOT NULL, response TEXT NOT NULL)',
  )
}
async function read<T>(db: Db, sql: string, bind: unknown[] = []) {
  const [row] = await db.execute<{ data: string }>(sql, ...bind)
  return row ? (JSON.parse(row.data) as T) : undefined
}
const metadata = async (db: Db) =>
  (await read<Meta>(db, 'SELECT data FROM session_state WHERE id=1')) ?? empty()
const readPlan = (db: Db, key: string) =>
  read<Plan>(db, 'SELECT payload AS data FROM plans WHERE key=?', [checkName(key)])
export async function snapshot(db: Db, key = '', offset = 0, saved = false): Promise<Snapshot> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Invalid page.')
  const state = await metadata(db)
  if (!state.revision) throw Error('Session has not started.')
  const selected = key || state.active
  const plan = selected ? await readPlan(db, selected) : undefined
  if (selected && !plan) throw Error('Unknown plan in this session.')
  if (state.ended && key && plan) return { ...state, plan, offset: 0, recent: [subject(plan)], total: 1 }
  if (state.ended && !key && !saved) return { ...state, offset: 0, recent: [], total: 0 }
  const rows = await db.execute<{ summary: string }>(
    'SELECT summary FROM plans ORDER BY touched DESC LIMIT 20 OFFSET ?',
    offset,
  )
  const [count] = await db.execute<{ n: number }>('SELECT COUNT(*) AS n FROM plans')
  return { ...state, plan, offset, recent: rows.map((r) => JSON.parse(r.summary) as Summary), total: count.n }
}
// Reserve an agent before the terminal runs it. Only callers that verified the old
// Rex block has gone may replace it, using its exact previous session ID.
export async function placements(db: Db) {
  await db.execute('CREATE TABLE IF NOT EXISTS placements (slot TEXT PRIMARY KEY, payload TEXT NOT NULL)')
  const rows = await db.execute<{ payload: string }>('SELECT payload FROM placements')
  return rows.map((row) => JSON.parse(row.payload) as Placement)
}
export async function claim(db: Db, entry: Placement, expected: string) {
  const key = slot(entry)
  const state = await metadata(db)
  const plan = await readPlan(db, entry.key)
  if (!state.revision || !plan || (state.ended && (!plan.handoff || entry.tier !== 'D')))
    throw Error('Session or plan unavailable.')
  if (
    entry.folder !== undefined &&
    (typeof entry.folder !== 'string' ||
      entry.folder.length > 2048 ||
      !entry.folder.startsWith('/') ||
      /[\x00-\x1f]/.test(entry.folder))
  )
    throw Error('Invalid project directory.')
  const current = (await placements(db)).find((p) => slot(p) === key)
  if (current?.session === entry.session) {
    if (
      current.anchor !== entry.anchor ||
      current.key !== entry.key ||
      current.agent !== entry.agent ||
      current.host !== entry.host ||
      current.tier !== entry.tier ||
      current.pin !== entry.pin
    )
      throw Error('Location changed.')
    if (current.ready || !entry.ready) return current
  } else if (entry.ready || (current?.session ?? '') !== expected)
    throw Error('An agent already owns this work. Reopen its session.')
  await db.execute('INSERT OR REPLACE INTO placements(slot,payload) VALUES(?,?)', key, JSON.stringify(entry))
  return entry
}
export async function apply(db: Db, command: Mutation): Promise<Receipt> {
  validate(command)
  const digest = createHash('sha256')
    .update(JSON.stringify(command, [...Object.keys(command), ...Object.keys(command.origin ?? {})].sort()))
    .digest('hex')
  const [existing] = await db.execute<{ digest: string; response: string }>(
    'SELECT digest,response FROM receipts WHERE request=?',
    command.request,
  )
  if (existing) {
    if (existing.digest !== digest) throw Error('That request ID already belongs to a different change.')
    return JSON.parse(existing.response)
  }
  const before = await metadata(db)
  const previous = await readPlan(db, command.key)
  const { meta, plan } = transition(before, previous, command)
  if (plan) {
    const summary = subject(plan)
    await db.execute(
      'INSERT OR REPLACE INTO plans(key,touched,summary,payload,temporary,handed) VALUES(?,?,?,?,?,?)',
      plan.name,
      meta.revision,
      JSON.stringify(summary),
      JSON.stringify(plan),
      Number(summary.temporary),
      Number(summary.handoff),
    )
  } else if (meta.ended) {
    await db.execute('DELETE FROM plans WHERE temporary=1 AND handed=0')
  }
  await db.execute('INSERT OR REPLACE INTO session_state(id,data) VALUES(1,?)', JSON.stringify(meta))
  const result = { revision: meta.revision, name: command.key, planRevision: plan?.revision ?? 0 }
  await db.execute(
    'INSERT INTO receipts(request,digest,response) VALUES(?,?,?)',
    command.request,
    digest,
    JSON.stringify(result),
  )
  return result
}
