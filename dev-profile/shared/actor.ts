import { actor, setup, UserError } from 'rivetkit'
import { db } from 'rivetkit/db'
import { apply, migrate, snapshot, claim, placements } from './store.ts'
import { allowed, type Ticket } from './auth.ts'
import { pool, sessionEdit, type Mutation, type Reply, type Placement } from './model.ts'

async function respond<T>(fn: () => Promise<T>): Promise<Reply<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not read session.' }
  }
}
const planSession = actor({
  db: db({ onMigrate: migrate }),
  onBeforeConnect(c, params: Ticket) {
    if (c.key.length !== 1 || !allowed(params, c.key[0]))
      throw new UserError('Session authentication failed.')
  },
  actions: {
    view(c, key = '', offset = 0, saved = false) {
      return respond(() => c.db.transaction((tx) => snapshot(tx, key, offset, saved)))
    },
    locations(c) {
      return respond(() => c.db.transaction((tx) => placements(tx)))
    },
    locate(c, entry: Placement, expected: string) {
      return respond(async () => {
        const grant = c.conn.params as Ticket
        if (!allowed(grant, c.key[0]) || grant.role !== 'session')
          throw Error('A session ticket is required.')
        return c.db.transaction((tx) => claim(tx, entry, expected))
      })
    },
    async update(c, cmd: Mutation) {
      return respond(async () => {
        const grant = c.conn.params as Ticket
        if (
          !allowed(grant, c.key[0]) ||
          (grant.role !== 'session' &&
            !(grant.role === 'plan' && grant.plan === cmd.key && !sessionEdit(cmd.op)))
        )
          throw Error('This connection cannot edit that plan.')
        const receipt = await c.db.transaction((tx) => apply(tx, cmd))
        c.broadcast('changed', receipt.revision)
        return receipt
      })
    },
  },
})
export const registry = setup({
  use: { planSession },
  node: { poolName: pool, version: 3 },
  startServices: false,
})
if (import.meta.main) {
  if (!process.env.RIVET_ENDPOINT || !process.env.RIVET_TOKEN || !process.env.RIVET_NAMESPACE)
    throw Error('Rivet is not configured.')
  registry.start()
}
