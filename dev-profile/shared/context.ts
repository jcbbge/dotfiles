import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { root, sessionPath, clean } from '../buildplan/plan.ts'
import { validId, type Snapshot } from './model.ts'

function file(id: string) {
  if (!validId(id)) throw Error('Invalid session ID.')
  return join(root, 'views', id + '.json')
}
function replace(path: string, body: string) {
  const tmp = path + '.' + randomUUID()
  try {
    writeFileSync(tmp, body, { mode: 0o600, flag: 'wx' })
    renameSync(tmp, path)
  } finally {
    rmSync(tmp, { force: true })
  }
}
export function cache(id: string, view: Snapshot) {
  if (view.ended) {
    rmSync(file(id), { force: true })
    return
  }
  if (view.offset || view.plan?.name !== view.active) return
  mkdirSync(join(root, 'views'), { recursive: true, mode: 0o700 })
  if ((cached(id)?.revision ?? -1) > view.revision) return
  replace(file(id), JSON.stringify(view))
}
export function cached(id: string): Snapshot | undefined {
  try {
    const value = JSON.parse(readFileSync(file(id), 'utf8'))
    return value.plan && value.revision ? value : undefined
  } catch {
    return
  }
}
export function remember(location: string, id: string) {
  if (!validId(id)) throw Error('Invalid session ID.')
  mkdirSync(join(root, 'sessions'), { recursive: true, mode: 0o700 })
  replace(sessionPath(location) + '.shared', id + '\n')
}
export function attached(location?: string) {
  if (!location) return
  try {
    const id = readFileSync(sessionPath(location) + '.shared', 'utf8').trim()
    if (validId(id)) return id
  } catch {
    return
  }
}
export function host() {
  return process.platform === 'darwin' ? 'M5' : 'Hive'
}
export function line(view: Snapshot) {
  const plan = view.plan
  if (!plan) return view.ended ? 'Session ended' : 'No plan selected'
  const open = plan.phases.flatMap((p) => p.steps).find((s) => !s.done)
  return (open ? '○ ' : '✓ ') + clean(plan.title || plan.name) + (open ? '  ·  ' + clean(open.text) : '')
}
