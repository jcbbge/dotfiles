import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { checkName, validId } from './model.ts'

export type Scope = 'read' | 'session' | 'plan'
export type Ticket = { id: string; role: Scope; plan: string; expires: string; mac: string }
function key() {
  const secret = readFileSync(join(homedir(), '.config', 'dev-profile', 'sessions.key'), 'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error('Invalid session signing key.')
  return secret
}
function sign(t: Omit<Ticket, 'mac'>, secret: string) {
  return createHmac('sha256', secret)
    .update(JSON.stringify([t.id, t.role, t.plan, t.expires]))
    .digest('hex')
}
export function ticket(id: string, role: Scope, plan = '', secret = key()): Ticket {
  if (!validId(id)) throw Error('Use the full session ID.')
  if (role === 'plan') checkName(plan)
  const data = { id, role, plan, expires: String(Date.now() + 90_000) }
  return { ...data, mac: sign(data, secret) }
}
export function allowed(t: Ticket, id: string, secret = key()) {
  return (
    !!t &&
    typeof id === 'string' &&
    validId(id) &&
    t.id === id &&
    typeof t.expires === 'string' &&
    /^\d{13}$/.test(t.expires) &&
    Number(t.expires) > Date.now() &&
    ['read', 'plan', 'session'].includes(t.role) &&
    typeof t.mac === 'string' &&
    /^[a-f0-9]{64}$/.test(t.mac) &&
    timingSafeEqual(Buffer.from(t.mac), Buffer.from(sign(t, secret)))
  )
}
