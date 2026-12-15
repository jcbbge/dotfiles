import { spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { parsePlan, starter } from './markdown.ts'

export type Step = { uid?: string; text: string; done: boolean; detail?: string }
export type Phase = { uid?: string; title: string; steps: Step[]; done?: boolean }
export type Plan = {
  name: string
  title?: string
  focus?: number
  phases: Phase[]
  revision?: number
  subtitle?: string
  note?: string
  source?: string
  starter?: boolean
  markdown?: string
  linked?: string
  temporary?: boolean
  handoff?: boolean
}

export const root = process.env.BUILDPLAN_HOME ?? join(homedir(), '.local', 'share', 'buildplan')
export const plans = join(root, 'plans')
const sessions = join(root, 'sessions')
export const slug = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
export const planPath = (name: string) => join(plans, slug(name) + '.json')
export const sessionPath = (id: string) => {
  if (!/^(?:rex-block:)?[A-Za-z0-9_-]{1,160}$/.test(id)) throw Error('Invalid session ID.')
  return join(sessions, id.replace(':', ''))
}
export const label = (plan: Plan) => plan.title ?? plan.name
export const phaseDone = (phase: Phase) =>
  phase.steps.length ? phase.steps.every((step) => step.done) : phase.done === true
export const box = (done: boolean) => (done ? '[X]' : '[ ]')
export const recordId = (name: string) =>
  'block/buildplan/' +
  (name.length <= 32 ? name : createHash('sha256').update(name).digest('hex').slice(0, 32))

// The same value can be printed to a terminal, a status line or a Rex label.
export function clean(text: string) {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
function required(value: string) {
  const text = clean(value)
  if (!text) throw Error('expected non-empty text')
  return text
}

// lockf on macOS and flock on Linux hold the directory lock until the parent's
// descriptor closes. The kernel also releases it if a writer dies.
export function locked<T>(fn: () => T, scope: 'plans' | 'views' = 'plans'): T {
  const directory = scope === 'plans' ? plans : sessions
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const fd = openSync(directory, 'r')
  try {
    const platform = process.platform === 'darwin'
    const r = spawnSync(platform ? '/usr/bin/lockf' : '/usr/bin/flock', [platform ? '-t' : '-w', '5', '3'], {
      stdio: ['ignore', 'ignore', 'pipe', fd],
    })
    if (r.error || r.status !== 0)
      throw Error(r.error?.message || r.stderr.toString().trim() || 'plan lock failed')
    return fn()
  } finally {
    closeSync(fd)
  }
}

function write(path: string, data: string) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, data, { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function load(name: string): Plan {
  const path = planPath(name)
  if (!slug(name) || !existsSync(path)) throw Error(`no plan named "${clean(name)}" (buildplan list)`)
  const plan: Plan = JSON.parse(readFileSync(path, 'utf8'))
  if (
    plan.name !== slug(name) ||
    !Array.isArray(plan.phases) ||
    plan.phases.some(
      (p) =>
        typeof p.title !== 'string' ||
        !Array.isArray(p.steps) ||
        p.steps.some((s) => typeof s.text !== 'string' || typeof s.done !== 'boolean'),
    )
  )
    throw Error(`invalid plan in ${path}`)
  if (plan.markdown) {
    const parsed = parsePlan(readFileSync(plan.markdown, 'utf8'))
    return { ...plan, phases: parsed.phases, subtitle: parsed.title || 'Build plan' }
  }
  return plan
}

export function save(plan: Plan) {
  if (plan.markdown) throw Error('Edit the linked plan at ' + clean(plan.markdown))
  plan.revision = (plan.revision ?? 0) + 1
  write(planPath(plan.name), JSON.stringify(plan, null, 2) + '\n')
}

export function linkPlan(name: string, markdown: string) {
  const key = slug(name)
  if (!key || key.length > 100) throw Error('Choose a short plan name.')
  parsePlan(readFileSync(markdown, 'utf8'))
  if (existsSync(planPath(key))) {
    const previous = load(name)
    if (previous.markdown === markdown) return previous
    throw Error('Name already in use. Choose a different name.')
  }
  write(
    planPath(key),
    JSON.stringify({ name: key, title: required(name), markdown, phases: [] }, null, 2) + '\n',
  )
  return load(key)
}

export function begin(title: string, key: string) {
  if (!key || slug(key) !== key || key.length > 100) throw Error('Choose a short plan name.')
  if (existsSync(planPath(key))) return load(key)
  const plan = starter(required(title), key)
  save(plan)
  return plan
}

export function replaceOutline(plan: Plan, source: string, revision?: number) {
  if (revision !== undefined && revision !== (plan.revision ?? 0))
    throw Error('Plan changed. Read it and retry.')
  if (revision === undefined && !plan.starter && plan.phases.length)
    throw Error('This plan has work. Read it and supply --revision N to replace the outline.')
  if (plan.linked) throw Error('Edit the linked source to change this plan.')
  const next = parsePlan(source)
  plan.phases = next.phases
  if (next.title) plan.title = required(next.title)
  delete plan.starter
  delete plan.focus
}

export function writeOutline(plan: Plan, source: string, revision?: number) {
  replaceOutline(plan, source, revision)
  save(plan)
}

export function stepId(plan: Plan, number: string) {
  if (!/^\d+$/.test(number) || Number(number) < 1) throw Error('Use a step number from the pane.')
  let n = Number(number)
  for (const [i, phase] of plan.phases.entries()) {
    if (n <= phase.steps.length) return i + 1 + '.' + n
    n -= phase.steps.length
  }
  throw Error('No step ' + number)
}

export function create(name: string, reuse = false) {
  const key = slug(name)
  if (!key || key.length > 100) throw Error('use a plan name with letters or digits, up to 100 characters')
  if (existsSync(planPath(key))) {
    if (reuse) return load(key)
    throw Error(`plan "${key}" already exists (buildplan use ${key})`)
  }
  const plan: Plan = { name: key, title: required(name), phases: [] }
  save(plan)
  return plan
}

export function boundPlan(session?: string) {
  if (!session || !existsSync(sessionPath(session))) return
  const name = readFileSync(sessionPath(session), 'utf8').trim()
  return existsSync(planPath(name)) ? name : undefined
}

export function bind(session: string | undefined, name: string) {
  if (!session) throw Error('no session id (pass --session <id>)')
  mkdirSync(sessions, { recursive: true, mode: 0o700 })
  write(sessionPath(session), slug(name) + '\n')
}

export function release(session?: string) {
  if (session) rmSync(sessionPath(session), { force: true })
}

export function previousView(key: string) {
  const path = sessionPath(key) + '.view'
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : undefined
}

export function setView(key: string, pane: string) {
  write(sessionPath(key) + '.view', pane)
}

export function parseId(plan: Plan, id: string) {
  if (!/^[1-9]\d*(?:\.[1-9]\d*)?$/.test(id))
    throw Error(`expected a phase or step number, got "${clean(id)}"`)
  const [p, s] = id.split('.').map(Number)
  const phase = plan.phases[p - 1]
  if (!phase) throw Error(`no phase ${p}`)
  if (s === undefined) return { phase, phaseIndex: p - 1 }
  const step = phase.steps[s - 1]
  if (!step) throw Error(`no step ${id}`)
  return { phase, phaseIndex: p - 1, step, stepIndex: s - 1 }
}

// A phase with children is always derived from them. Adding work reopens it.
export function change(plan: Plan, op: string, args: string[]): string | undefined {
  if (plan.markdown || plan.linked) throw Error('Edit the linked source to change this plan.')
  delete plan.starter
  if (op === 'phase') {
    plan.phases.push({ title: required(args.join(' ')), steps: [] })
    return String(plan.phases.length)
  }
  if (!args.length) throw Error(`usage: buildplan ${op} <id>`)
  if (op === 'done' || op === 'undo') {
    const entries = args.map((id) => parseId(plan, id))
    for (const { phase, step } of entries) {
      if (step) step.done = op === 'done'
      else if (phase.steps.length) for (const item of phase.steps) item.done = op === 'done'
      else phase.done = op === 'done'
    }
    return args[0]
  }
  const [id, ...text] = args
  if (op === 'focus' && id === 'auto') {
    delete plan.focus
    return
  }
  const { phase, step, phaseIndex, stepIndex } = parseId(plan, id)
  if (op === 'step') {
    if (step) throw Error('use the phase number for a new step')
    phase.steps.push({ text: required(text.join(' ')), done: false })
    delete phase.done
    return id + '.' + phase.steps.length
  }
  if (op === 'edit') {
    if (step) step.text = required(text.join(' '))
    else phase.title = required(text.join(' '))
  } else if (op === 'rm') {
    if (stepIndex !== undefined) phase.steps.splice(stepIndex, 1)
    else {
      plan.phases.splice(phaseIndex, 1)
      if (plan.focus === phaseIndex + 1) delete plan.focus
      else if (plan.focus && plan.focus > phaseIndex + 1) plan.focus--
    }
  } else if (op === 'focus' && !step) plan.focus = phaseIndex + 1
  else throw Error(`invalid ${op} request`)
  return id
}
