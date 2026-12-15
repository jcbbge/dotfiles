import { createClient } from 'rivetkit/client'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { registry } from './actor.ts'
import { ticket } from './auth.ts'
import {
  actorName,
  pool,
  sessionEdit,
  validId,
  type Snapshot,
  type Mutation,
  type Reply,
  type Receipt,
  type Placement,
} from './model.ts'

export class PlanError extends Error {}
function settings() {
  const file = process.platform === 'darwin' ? 'm5.env' : 'node.env'
  const {
    RIVET_TOKEN: token,
    RIVET_NAMESPACE: namespace,
    RIVET_ENDPOINT: endpoint,
  } = parseEnv(readFileSync(join(homedir(), '.config', 'rivet', file), 'utf8'))
  if (!token || namespace !== 'default' || !/^http:\/\/127\.0\.0\.1:(6420|7420)$/.test(endpoint ?? ''))
    throw new PlanError('Check this host’s private Rivet connection.')
  return { endpoint, namespace, token, poolName: pool, disableMetadataLookup: true }
}
function client() {
  return createClient<typeof registry>(settings())
}
export function result<T>(response: Reply<T>): T {
  if (!response.ok) throw new PlanError(response.error)
  return response.value
}
export async function bounded<T>(fn: () => Promise<T>, timeout = 8000) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error('Timeout')), timeout)
      }),
    ])
  } catch (e) {
    if (e instanceof PlanError) throw e
    if (process.env.BUILDPLAN_DEBUG === '1')
      console.error('Rivet', (e as { name?: string }).name, (e as { code?: string }).code)
    throw new PlanError(
      'Hive did not confirm the request. Check the connection and read the session before retrying.',
    )
  } finally {
    clearTimeout(timer)
  }
}
export function connect(id: string) {
  if (!validId(id)) throw new PlanError('Use the full session ID.')
  const api = client()
  const viewer = () =>
    api.planSession.get([id], { params: ticket(id, 'read'), getParams: async () => ticket(id, 'read') })
  const read = async (name = '', offset = 0, saved = false): Promise<Snapshot> =>
    bounded(async () => result(await viewer().view(name, offset, saved)))
  const change = async (cmd: Omit<Mutation, 'request'> & { request?: string }): Promise<Receipt> => {
    const request = cmd.request || randomUUID()
    const payload = { ...cmd, request }
    const auth = sessionEdit(cmd.op) ? ticket(id, 'session') : ticket(id, 'plan', cmd.key)
    const handle =
      cmd.op === 'start'
        ? api.planSession.getOrCreate([id], { params: auth, poolName: pool })
        : api.planSession.get([id], { params: auth })
    return bounded(async () => result(await handle.update(payload)))
  }
  const locations = () => bounded(async () => result(await viewer().locations()))
  const locate = (entry: Placement, expected = '') =>
    bounded(async () =>
      result(await api.planSession.get([id], { params: ticket(id, 'session') }).locate(entry, expected)),
    )
  return {
    id,
    read,
    change,
    locations,
    locate,
    watch: () => viewer().connect(),
    dispose: () => api.dispose(),
  }
}
export type Connection = ReturnType<typeof connect>
export async function withSession<T>(id: string, run: (c: Connection) => Promise<T>) {
  const c = connect(id)
  try {
    return await run(c)
  } finally {
    await c.dispose()
  }
}
export async function sessions(cursor = '') {
  const { endpoint, namespace, token } = settings()
  const query = new URLSearchParams({ namespace, name: actorName, limit: '20' })
  if (cursor) query.set('cursor', cursor)
  return bounded(async () => {
    const r = await fetch(endpoint + '/actors?' + query, {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(4000),
    })
    if (!r.ok) throw Error('Session list unavailable.')
    const data = (await r.json()) as {
      actors: { key: string | string[]; id: string }[]
      pagination?: { cursor?: string }
    }
    const ids = data.actors.flatMap((row) => {
      const k = Array.isArray(row.key) ? row.key[0] : row.key
      return typeof k === 'string' && validId(k) ? [k] : []
    })
    return { ids, cursor: data.pagination?.cursor ?? '' }
  })
}
