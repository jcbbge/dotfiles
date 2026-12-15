import { randomUUID } from 'node:crypto'
import {
  change,
  clean,
  label,
  phaseDone,
  replaceOutline,
  slug,
  stepId,
  type Plan,
} from '../buildplan/plan.ts'
import { parsePlan, starter } from '../buildplan/markdown.ts'

export const pool = 'dev-profile'
export const actorName = 'planSession'
export const sessionId = () => 's-' + randomUUID().replaceAll('-', '')
export const validId = (key: string) => /^s-[a-f0-9]{32}$/.test(key)
export function checkName(name: string) {
  if (!name || name.length > 100 || name !== slug(name))
    throw Error('Use a short plan key with letters or digits.')
  return name
}
export type Origin = { host: 'M5' | 'hive'; revision: string; dirty: boolean }
export type Meta = {
  revision: number
  active: string
  ended: boolean
  title: string
  project?: string
  origin?: Origin
}
export type Placement = {
  host: 'M5' | 'hive'
  tier: 'F' | 'D'
  agent: 'claude' | 'pi' | 'codex'
  session: string
  anchor: string
  key: string
  pin: boolean
  ready: boolean
  folder?: string
  role?: string
}
export function slot(p: Placement) {
  if (
    !p ||
    !['M5', 'hive'].includes(p.host) ||
    !['F', 'D'].includes(p.tier) ||
    !['claude', 'pi', 'codex'].includes(p.agent) ||
    typeof p.session !== 'string' ||
    typeof p.anchor !== 'string' ||
    !/^session:[\da-f-]{36}$/i.test(p.session) ||
    !/^block:[\da-f-]{36}$/i.test(p.anchor) ||
    typeof p.pin !== 'boolean' ||
    typeof p.ready !== 'boolean' ||
    (p.tier === 'D' && !p.pin) ||
    (p.role !== undefined && (typeof p.role !== 'string' || !/^(orch|cord-[a-z0-9_-]{1,70})$/.test(p.role)))
  )
    throw Error('Invalid terminal location.')
  const key = checkName(p.key)
  return p.role ? 'role:' + p.role : p.tier === 'D' ? 'D:' + key : 'F:' + p.host + ':' + (p.pin ? key : '')
}
export type Summary = {
  name: string
  title: string
  complete: boolean
  checked: number
  total: number
  temporary: boolean
  handoff: boolean
}
export type Snapshot = Meta & { plan?: Plan; recent: Summary[]; total: number; offset: number }
export type Mutation = {
  request: string
  expected: number
  op: string
  key: string
  args: string[]
  source?: string
  project?: string
  origin?: Origin
  replace?: boolean
}
export type Receipt = { revision: number; name: string; planRevision: number }
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string }
export const subject = (plan: Plan): Summary => {
  const steps = plan.phases.flatMap((p) => p.steps)
  return {
    name: plan.name,
    title: clean(label(plan)),
    complete: !!plan.phases.length && plan.phases.every(phaseDone),
    checked: steps.filter((s) => s.done).length,
    total: steps.length,
    temporary: !!plan.temporary,
    handoff: !!plan.handoff,
  }
}
const structural = new Set(['start', 'new', 'quick', 'use', 'import', 'end'])
export const sessionEdit = (op: string) => structural.has(op)
export function validate(command: Mutation) {
  if (
    !command ||
    typeof command.op !== 'string' ||
    !Array.isArray(command.args) ||
    command.args.some((s) => typeof s !== 'string' || s.length > 2000) ||
    command.args.length > 256 ||
    !Number.isSafeInteger(command.expected) ||
    command.expected < 0 ||
    typeof command.request !== 'string' ||
    !/^[a-zA-Z0-9_-]{8,80}$/.test(command.request) ||
    typeof command.key !== 'string' ||
    (command.source !== undefined &&
      (typeof command.source !== 'string' || command.source.length > 180000)) ||
    (command.project !== undefined && !/^[A-Za-z0-9][\w.-]{0,95}$/.test(command.project)) ||
    (command.origin !== undefined &&
      (!command.origin ||
        !['M5', 'hive'].includes(command.origin.host) ||
        !/^[a-f0-9]{40,64}$/.test(command.origin.revision) ||
        typeof command.origin.dirty !== 'boolean')) ||
    (command.replace !== undefined && typeof command.replace !== 'boolean')
  )
    throw Error('Invalid plan change.')
  checkName(command.key)
}
export const empty = (): Meta => ({ active: '', revision: 0, ended: false, title: '' })
function short(value: string, what: string) {
  const trimmed = clean(value || '')
  if (!trimmed || trimmed.length > 180) throw Error('Choose a short ' + what + '.')
  return trimmed
}
export function transition(before: Meta, prior: Plan | undefined, cmd: Mutation) {
  validate(cmd)
  const { op, args, key, expected } = cmd
  const meta = { ...before, revision: before.revision + 1 }
  if (!before.revision && op !== 'start') throw Error('This session has not started.')
  if (before.ended && (sessionEdit(op) || !prior?.handoff || op === 'handoff'))
    throw Error('This session has ended.')
  if (expected !== (sessionEdit(op) ? before.revision : prior?.revision))
    throw Error('Plan changed. Read it and retry.')
  if (op === 'end') return { meta: { ...meta, ended: true, active: '', title: '' }, plan: undefined }
  let plan: Plan
  if (sessionEdit(op)) {
    meta.active = key
    if (op === 'use') {
      if (!prior) throw Error('Unknown plan in this session.')
      return { meta, plan: prior }
    }
    if (prior || (op === 'start' && before.revision))
      throw Error('Plan key already exists. Use the existing plan.')
    const title = short(args[0], 'plan title')
    if (op === 'start') {
      meta.title = title
      meta.project = cmd.project
      meta.origin = cmd.origin
    }
    if (op === 'quick') {
      if (args.length < 2) throw Error('Include at least one step after the title.')
      plan = {
        name: key,
        title,
        temporary: true,
        phases: [
          { title: 'Next', steps: args.slice(1).map((text) => ({ text: short(text, 'step'), done: false })) },
        ],
      }
    } else if (cmd.source !== undefined) {
      const outline = parsePlan(cmd.source)
      plan = { name: key, title, phases: outline.phases }
      if (args[1]) plan.linked = short(args[1], 'source reference')
    } else if (op === 'import') throw Error('A plan outline is required.')
    else plan = starter(title, key)
  } else {
    if (!prior) throw Error('Unknown plan in this session.')
    plan = structuredClone(prior)
    if (op === 'handoff') plan.handoff = true
    else if (op === 'return') delete plan.handoff
    else if (op === 'write') replaceOutline(plan, cmd.source ?? '', cmd.replace ? expected : undefined)
    else if (op === 'check' || op === 'uncheck')
      change(
        plan,
        op === 'check' ? 'done' : 'undo',
        args.map((n) => stepId(plan, n)),
      )
    else if (['done', 'undo', 'phase', 'step', 'edit', 'rm', 'focus'].includes(op)) change(plan, op, args)
    else throw Error('Unknown change to session.')
  }
  for (const phase of plan.phases) {
    phase.uid ??= randomUUID()
    for (const step of phase.steps) step.uid ??= randomUUID()
  }
  plan.revision = (prior?.revision ?? 0) + 1
  if (subject(plan).complete) delete plan.handoff
  if (Buffer.byteLength(JSON.stringify(plan)) > 240000) throw Error('Split this plan into smaller pieces.')
  return { meta, plan }
}
