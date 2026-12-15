// Run only in a disposable home with a test signing key and a private loopback port.
import { strict as assert } from 'node:assert'
import { setupTest } from 'rivetkit/test'
import { registry } from '../shared/actor.ts'
import { ticket } from '../shared/auth.ts'
import { sessionId } from '../shared/model.ts'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const id = sessionId()
assert.equal(readFileSync(join(homedir(), '.session-test'), 'utf8').trim(), 'isolated')
assert.ok(!process.env.RIVET_ENDPOINT && !process.env.RIVET_TOKEN)
const port = Number(process.env.TEST_PORT)
assert.ok(Number.isSafeInteger(port) && port > 1024 && port <= 65535)
Object.assign(registry.config, {
  engineHost: '127.0.0.1',
  enginePort: port,
  startEngine: true,
  startServices: false,
})
let finish
try {
  const { client } = await setupTest(
    {
      onTestFinished(cb) {
        finish = cb
      },
    },
    registry,
  )
  const handle = (role, plan = '') => client.planSession.get([id], { params: ticket(id, role, plan) })
  const key = 'proof'
  const start = { op: 'start', key, expected: 0, request: randomUUID(), args: ['Test session'] }
  const first = await client.planSession.getOrCreate([id], { params: ticket(id, 'session') }).update(start)
  assert.ok(first.ok, JSON.stringify(first))
  assert.equal(first.value.revision, 1)
  const viewer = handle('read').connect()
  const changed = new Promise((resolve) => viewer.on('changed', resolve))
  const view = await viewer.view('', 0)
  assert.equal(view.value.revision, 1)
  assert.equal(view.value.total, 1)
  const position = {
    host: 'hive',
    tier: 'D',
    key,
    agent: 'pi',
    pin: true,
    ready: false,
    session: 'session:' + randomUUID(),
    anchor: 'block:' + randomUUID(),
  }
  assert.equal((await viewer.locate(position, '')).ok, false)
  assert.equal((await handle('plan', key).locate(position, '')).ok, false)
  const rivals = await Promise.all(
    [position, { ...position, host: 'M5', session: 'session:' + randomUUID() }].map((p) =>
      handle('session').locate(p, ''),
    ),
  )
  assert.equal(rivals.filter((r) => r.ok).length, 1)
  const owner = rivals.find((r) => r.ok).value
  assert.equal((await handle('session').locate({ ...owner, ready: true }, '')).ok, true)
  assert.equal((await viewer.locations()).value[0].ready, true)
  const change = { op: 'check', key, expected: 1, args: ['01'], request: randomUUID() }
  assert.equal((await viewer.update(change)).ok, false)
  assert.equal((await handle('plan', 'other').update(change)).ok, false)
  const saved = await handle('plan', key).update(change)
  assert.equal(saved.ok, true)
  assert.equal(await changed, 2)
  assert.deepEqual(await handle('plan', key).update(change), saved)
  assert.equal((await handle('plan', key).update({ ...change, request: randomUUID() })).ok, false)
  assert.equal((await viewer.view('', 0)).value.recent[0].checked, 1)
  assert.equal(
    (await handle('session').update({ op: 'end', key, expected: 2, args: [], request: randomUUID() })).ok,
    true,
  )
  assert.equal((await viewer.view('', 0)).value.ended, true)
  assert.equal((await viewer.view('', 0, true)).value.recent.length, 1)
  assert.equal((await viewer.view('', 0)).value.recent.length, 0)
  await viewer.dispose()
  console.log(
    'PASS native auth, transactions, scope, concurrent ownership, events, retry, stale edit and end',
  )
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  if (finish) await finish()
  await registry.shutdown()
}
